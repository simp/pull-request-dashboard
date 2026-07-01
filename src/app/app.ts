import { ChangeDetectionStrategy, Component, signal, computed, inject, effect } from '@angular/core';
import { DOCUMENT, DatePipe } from '@angular/common';
import { SearchFormComponent } from './components/search-form/search-form.component';
import { PrListComponent, NoteChange, PinChange } from './components/pr-list/pr-list.component';
import { getSourceRepositoryUrl } from './config/source-repository-url';
import { SessionStorageService, SESSION_KEYS } from './services/session-storage.service';
import { PrListService } from './services/pr-list.service';
import { NotesService } from './services/notes.service';
import { HttpCacheService } from './services/http-cache.service';
import { noteKey } from './services/pr-derive';
import { DashboardPr, GitHubPullListItem } from './models/pull-request.model';

const DEFAULT_NOTES_REPO = 'simp/pull-request-dashboard';
const BATCH = 8;
/** localStorage key for the last scan snapshot (shown instantly on reload). */
const SNAPSHOT_KEY = 'pr-scan-snapshot-v1';

interface ScanSnapshot {
  org: string;
  at: string;
  prs: DashboardPr[];
}

@Component({
  selector: 'app-root',
  imports: [SearchFormComponent, PrListComponent, DatePipe],
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  readonly sourceRepositoryUrl = getSourceRepositoryUrl();
  private storage = inject(SessionStorageService);
  private prService = inject(PrListService);
  private notesService = inject(NotesService);
  private httpCache = inject(HttpCacheService);
  private doc = inject(DOCUMENT);

  // --- STATE SIGNALS ---
  organization = signal<string>(this.storage.get(SESSION_KEYS.organization) || 'simp');
  token = signal<string>(this.storage.get(SESSION_KEYS.token));
  notesRepo = signal<string>(this.storage.get(SESSION_KEYS.notesRepo) || DEFAULT_NOTES_REPO);
  darkMode = signal<boolean>(this.getInitialDarkMode());
  prs = signal<DashboardPr[]>([]);
  isLoading = signal<boolean>(false);
  error = signal<string | null>(null);
  searched = signal<boolean>(false);
  progress = signal<{ phase: string; done: number; total: number }>({ phase: '', done: 0, total: 0 });
  notesAvailable = signal<boolean>(false);
  notesReason = signal<string | null>(null);
  searchWarning = signal<string | null>(null);
  /** When set, the shown rows came from a saved snapshot, not a live scan. */
  cachedAt = signal<string | null>(null);

  formValid = computed(() => this.organization().trim() !== '' && this.token().trim() !== '');

  constructor() {
    this.restoreSnapshot();
    effect(() => {
      if (this.darkMode()) {
        this.doc.documentElement.classList.add('dark');
      } else {
        this.doc.documentElement.classList.remove('dark');
      }
    });
  }

  private getInitialDarkMode(): boolean {
    try {
      const stored = localStorage.getItem('theme');
      if (stored) return stored === 'dark';
    } catch {
      /* storage unavailable */
    }
    try {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        return window.matchMedia('(prefers-color-scheme: dark)').matches;
      }
    } catch {
      /* matchMedia unavailable */
    }
    return false;
  }

  toggleDarkMode(): void {
    const next = !this.darkMode();
    this.darkMode.set(next);
    try {
      localStorage.setItem('theme', next ? 'dark' : 'light');
    } catch {
      /* storage unavailable */
    }
  }

  // --- SCAN ORCHESTRATION ---
  async scan(): Promise<void> {
    if (!this.formValid()) {
      this.error.set('Organization and Personal Access Token are required.');
      return;
    }
    this.isLoading.set(true);
    this.error.set(null);
    this.searchWarning.set(null);
    this.cachedAt.set(null); // a live scan supersedes the snapshot
    this.prs.set([]);
    this.searched.set(true);

    const org = this.organization().trim();
    const token = this.token().trim();
    const notesRepo = (this.notesRepo().trim() || DEFAULT_NOTES_REPO);
    this.organization.set(org);
    this.token.set(token);
    this.notesRepo.set(notesRepo);
    this.storage.set(SESSION_KEYS.organization, org);
    this.storage.set(SESSION_KEYS.token, token);
    this.storage.set(SESSION_KEYS.notesRepo, notesRepo);

    try {
      // Load shared notes + pins (one file), then discover repos with open PRs.
      this.progress.set({ phase: 'Loading notes', done: 0, total: 0 });
      const notes = await this.notesService.loadAll(notesRepo, token);
      this.notesAvailable.set(notes.available);
      this.notesReason.set(notes.reason ?? null);

      this.progress.set({ phase: 'Discovering repositories', done: 0, total: 0 });
      const discovery = await this.prService.discoverReposWithOpenPrs(org, token);
      if (discovery.incomplete) {
        this.searchWarning.set(
          'The org has more than 1000 open PRs — GitHub search is capped, so some may be missing.',
        );
      }

      // Phase 1: list open PRs per repo → seed rows (bots/notes/pins attached).
      this.progress.set({ phase: 'Listing pull requests', done: 0, total: discovery.repos.length });
      const rows: DashboardPr[] = [];
      const rawByKey = new Map<string, GitHubPullListItem>();
      for (let i = 0; i < discovery.repos.length; i += BATCH) {
        const batch = discovery.repos.slice(i, i + BATCH);
        const lists = await Promise.all(
          batch.map(async (r) => ({
            r,
            pulls: await this.prService.listOpenPulls(r.owner, r.repo, token).catch(() => []),
          })),
        );
        for (const { r, pulls } of lists) {
          for (const pull of pulls) {
            rows.push(this.prService.toBaseRow(r.owner, r.repo, pull, notes.notesByKey, notes.pinsByKey));
            rawByKey.set(noteKey(r.owner, r.repo, pull.number), pull);
          }
        }
        this.prs.set([...rows]);
        this.progress.update((p) => ({ ...p, done: Math.min(p.done + batch.length, p.total) }));
      }

      // Phase 2: enrich each PR with review state + CI (batched).
      this.progress.set({ phase: 'Fetching CI & reviews', done: 0, total: rows.length });
      for (let i = 0; i < rows.length; i += BATCH) {
        const batch = rows.slice(i, i + BATCH);
        await Promise.all(
          batch.map(async (row) => {
            const raw = rawByKey.get(noteKey(row.owner, row.repo, row.number));
            if (!raw) return;
            const [review, ci] = await Promise.all([
              this.prService.enrichReviews(row.owner, row.repo, raw, token),
              this.prService.ciForSha(row.owner, row.repo, row.headSha, token),
            ]);
            this.patchRow(row.owner, row.repo, row.number, { ci, loading: false, ...review });
          }),
        );
        this.progress.update((p) => ({ ...p, done: Math.min(p.done + batch.length, p.total) }));
      }

      this.saveSnapshot(org);
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'An unknown error occurred.');
    } finally {
      this.isLoading.set(false);
      this.httpCache.flush(); // persist any ETags gathered this scan
    }
  }

  /** Save the current rows so a reload can show them instantly. */
  private saveSnapshot(org: string): void {
    try {
      const snapshot: ScanSnapshot = { org, at: new Date().toISOString(), prs: this.prs() };
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
    } catch {
      /* over quota / unavailable — skip snapshot */
    }
  }

  /** On load, show the last scan's rows (for the current org) until a rescan. */
  private restoreSnapshot(): void {
    try {
      const raw = localStorage.getItem(SNAPSHOT_KEY);
      if (!raw) return;
      const snapshot = JSON.parse(raw) as ScanSnapshot;
      if (snapshot.org !== this.organization() || !Array.isArray(snapshot.prs)) return;
      this.prs.set(snapshot.prs);
      this.searched.set(true);
      this.cachedAt.set(snapshot.at);
    } catch {
      /* corrupt snapshot — ignore */
    }
  }

  private patchRow(
    owner: string,
    repo: string,
    number: number,
    patch: Partial<DashboardPr>,
  ): void {
    this.prs.update((rows) =>
      rows.map((p) =>
        p.owner === owner && p.repo === repo && p.number === number ? { ...p, ...patch } : p,
      ),
    );
  }

  onNoteChange(change: NoteChange): void {
    this.patchRow(change.owner, change.repo, change.number, { note: change.note });
  }

  onPinChange(change: PinChange): void {
    this.patchRow(change.owner, change.repo, change.number, { pin: change.pin });
  }
}

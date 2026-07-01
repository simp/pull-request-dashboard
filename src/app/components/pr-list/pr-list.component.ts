import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { NotePanelComponent } from '../note-panel/note-panel.component';
import { CiStatus, DashboardPr, PrNote, ReviewStatus } from '../../models/pull-request.model';

type CiFilter = 'all' | 'success' | 'failure' | 'pending' | 'unknown';
type ReviewerFilter = 'all' | 'none' | 'reviewed';
type NoteFilter = 'all' | 'with' | 'without';
type SortKey = 'updated' | 'created' | 'repo';

/** A note change bubbled up so the owning signal can patch the matching row. */
export interface NoteChange {
  owner: string;
  repo: string;
  number: number;
  /** The saved note, or null when it was deleted. */
  note: PrNote | null;
}

@Component({
  selector: 'app-pr-list',
  imports: [NotePanelComponent],
  templateUrl: './pr-list.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PrListComponent {
  prs = input<DashboardPr[]>([]);
  notesRepo = input('');
  token = input('');
  notesAvailable = input(false);
  notesReason = input<string | null>(null);

  noteChange = output<NoteChange>();

  // --- filter state ---
  showBots = signal(false);
  hideDrafts = signal(false);
  ciFilter = signal<CiFilter>('all');
  reviewerFilter = signal<ReviewerFilter>('all');
  noteFilter = signal<NoteFilter>('all');
  search = signal('');
  sortKey = signal<SortKey>('updated');

  botCount = computed(() => this.prs().filter((p) => p.isBot).length);

  visible = computed<DashboardPr[]>(() => {
    const term = this.search().trim().toLowerCase();
    const ci = this.ciFilter();
    const rev = this.reviewerFilter();
    const note = this.noteFilter();
    const showBots = this.showBots();
    const hideDrafts = this.hideDrafts();

    const rows = this.prs().filter((p) => {
      if (!showBots && p.isBot) return false;
      if (hideDrafts && p.isDraft) return false;
      if (ci !== 'all' && p.ci !== ci) return false;
      if (rev === 'none' && p.hasReviewer) return false;
      if (rev === 'reviewed' && !p.hasReviewer) return false;
      if (note === 'with' && !p.note) return false;
      if (note === 'without' && p.note) return false;
      if (term) {
        const hay = `${p.repo} ${p.title} ${p.author}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });

    const key = this.sortKey();
    return [...rows].sort((a, b) => {
      if (key === 'repo') {
        return a.repo.localeCompare(b.repo) || a.number - b.number;
      }
      const field = key === 'created' ? 'createdAt' : 'updatedAt';
      return b[field].localeCompare(a[field]); // most recent first
    });
  });

  // --- summary (over all non-bot rows, matching the default view) ---
  private humanRows = computed(() => this.prs().filter((p) => !p.isBot));
  summary = computed(() => {
    const rows = this.humanRows();
    return {
      total: this.prs().length,
      human: rows.length,
      failing: rows.filter((p) => p.ci === 'failure').length,
      noReviewer: rows.filter((p) => !p.hasReviewer && !p.isDraft).length,
    };
  });

  onSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  onCiFilter(event: Event): void {
    this.ciFilter.set((event.target as HTMLSelectElement).value as CiFilter);
  }

  onReviewerFilter(event: Event): void {
    this.reviewerFilter.set((event.target as HTMLSelectElement).value as ReviewerFilter);
  }

  onNoteFilter(event: Event): void {
    this.noteFilter.set((event.target as HTMLSelectElement).value as NoteFilter);
  }

  onSort(event: Event): void {
    this.sortKey.set((event.target as HTMLSelectElement).value as SortKey);
  }

  onNoteChange(pr: DashboardPr, note: PrNote | null): void {
    this.noteChange.emit({ owner: pr.owner, repo: pr.repo, number: pr.number, note });
  }

  // --- presentation helpers ---
  ciLabel(ci: CiStatus): string {
    return { success: 'CI passing', failure: 'CI failing', pending: 'CI running', unknown: 'No CI' }[ci];
  }

  ciClass(ci: CiStatus): string {
    switch (ci) {
      case 'success':
        return 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30';
      case 'failure':
        return 'bg-rose-500/10 text-rose-500 border-rose-500/30';
      case 'pending':
        return 'bg-amber-500/10 text-amber-500 border-amber-500/30';
      default:
        return 'bg-ghost text-ink-3 border-edge';
    }
  }

  reviewLabel(s: ReviewStatus): string {
    return {
      approved: 'Approved',
      changes_requested: 'Changes requested',
      commented: 'Commented',
      requested: 'Review requested',
      none: 'No reviewer',
    }[s];
  }

  reviewClass(s: ReviewStatus): string {
    switch (s) {
      case 'approved':
        return 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30';
      case 'changes_requested':
        return 'bg-rose-500/10 text-rose-500 border-rose-500/30';
      case 'commented':
      case 'requested':
        return 'bg-sky-500/10 text-sky-500 border-sky-500/30';
      default:
        return 'bg-amber-500/10 text-amber-500 border-amber-500/30';
    }
  }

  closesNumbers(pr: DashboardPr): string {
    return pr.closesIssues.map((i) => '#' + i.number).join(', ');
  }
}

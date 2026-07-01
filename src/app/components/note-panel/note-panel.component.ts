import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { NotesService } from '../../services/notes.service';
import { DashboardPr, PrNoteRef, PrNoteThread } from '../../models/pull-request.model';

/**
 * Expandable notes widget for one PR. Shows the note count as a toggle; when
 * open, lazily loads the thread from the notes repo and lets the user append a
 * note. Emits `noteChange` with the updated pointer so the parent can refresh
 * the row's badge without a full rescan.
 */
@Component({
  selector: 'app-note-panel',
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="text-xs">
      <button
        type="button"
        (click)="toggle()"
        [disabled]="!notesAvailable()"
        class="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-edge bg-ghost text-ink-2 hover:text-ink hover:border-edge-2 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        [attr.aria-expanded]="expanded()"
        [title]="notesAvailable() ? 'View / add notes' : (notesReason() || 'Notes unavailable')"
      >
        <svg class="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M8 10h8M8 14h5M21 12a9 9 0 0 1-9 9 9 9 0 0 1-4-.94L3 21l1.06-4A9 9 0 1 1 21 12z"/>
        </svg>
        @if (count() > 0) {
          <span class="font-medium text-ink">{{ count() }}</span>
          <span>note{{ count() === 1 ? '' : 's' }}</span>
        } @else {
          <span>Add note</span>
        }
      </button>

      @if (expanded()) {
        <div class="mt-2 rounded-md border border-edge bg-page p-3 space-y-3">

          @if (loadingThread()) {
            <p class="text-ink-3">Loading notes…</p>
          } @else if (thread(); as t) {
            @if (t.entries.length === 0) {
              <p class="text-ink-3">No notes yet — add the first below.</p>
            } @else {
              <ul class="space-y-2.5">
                @for (entry of t.entries; track entry.url) {
                  <li class="border-l-2 border-edge-2 pl-3">
                    <div class="flex items-center gap-2 text-ink-3">
                      <span class="font-medium text-ink-2">{{ entry.author }}</span>
                      <span>·</span>
                      <span>{{ entry.createdAt | date: 'medium' }}</span>
                    </div>
                    <p class="mt-0.5 text-ink whitespace-pre-wrap break-words">{{ entry.body }}</p>
                  </li>
                }
              </ul>
            }
            <a
              [href]="t.issueUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-block text-accent hover:underline"
            >Open note thread on GitHub ↗</a>
          }

          @if (error()) {
            <p class="text-rose-400">{{ error() }}</p>
          }

          <div class="space-y-2 pt-1">
            <label [for]="'note-' + prId()" class="sr-only">Add a note</label>
            <textarea
              [id]="'note-' + prId()"
              [value]="draft()"
              (input)="onDraft($event)"
              rows="2"
              placeholder="Why is this PR blocked / waiting? Add context for the team…"
              class="w-full bg-ghost border border-edge rounded-md px-3 py-2 text-ink placeholder:text-ink-3 focus:ring-2 focus:ring-accent focus:outline-none transition"
            ></textarea>
            <div class="flex justify-end">
              <button
                type="button"
                (click)="save()"
                [disabled]="saving() || draft().trim() === ''"
                class="px-3 py-1.5 bg-accent text-white font-medium rounded-md hover:bg-accent-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {{ saving() ? 'Saving…' : 'Add note' }}
              </button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class NotePanelComponent {
  private notes = inject(NotesService);

  pr = input.required<DashboardPr>();
  notesRepo = input('');
  token = input('');
  notesAvailable = input(false);
  notesReason = input<string | null>(null);

  noteChange = output<PrNoteRef>();

  expanded = signal(false);
  thread = signal<PrNoteThread | null>(null);
  loadingThread = signal(false);
  saving = signal(false);
  draft = signal('');
  error = signal<string | null>(null);

  count = computed(() => this.pr().note?.noteCount ?? 0);
  prId = computed(() => `${this.pr().repo}-${this.pr().number}`);

  toggle(): void {
    const next = !this.expanded();
    this.expanded.set(next);
    if (next && this.pr().note && !this.thread()) {
      void this.load();
    }
  }

  onDraft(event: Event): void {
    this.draft.set((event.target as HTMLTextAreaElement).value);
  }

  private async load(): Promise<void> {
    const ref = this.pr().note;
    if (!ref) return;
    this.loadingThread.set(true);
    this.error.set(null);
    try {
      this.thread.set(await this.notes.loadThread(this.notesRepo(), ref.issueNumber, this.token()));
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load notes.');
    } finally {
      this.loadingThread.set(false);
    }
  }

  async save(): Promise<void> {
    const body = this.draft().trim();
    if (body === '') return;
    this.saving.set(true);
    this.error.set(null);
    const pr = this.pr();
    try {
      const ref = await this.notes.addNote(
        this.notesRepo(),
        { owner: pr.owner, repo: pr.repo, number: pr.number, title: pr.title, html_url: pr.html_url },
        pr.note,
        body,
        this.token(),
      );
      this.draft.set('');
      this.noteChange.emit(ref);
      // Refresh the visible thread from the pointer we just wrote to.
      this.thread.set(await this.notes.loadThread(this.notesRepo(), ref.issueNumber, this.token()));
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Failed to add note.');
    } finally {
      this.saving.set(false);
    }
  }
}

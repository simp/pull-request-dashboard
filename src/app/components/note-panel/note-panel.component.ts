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
import { DashboardPr, PrNote } from '../../models/pull-request.model';
import { noteKey } from '../../services/pr-derive';

/**
 * Compact quick-note dropdown for one PR. Shows the current note (if any) and,
 * when open, lets the user edit/save or delete it. Emits `noteChange` with the
 * saved note (or null on delete) so the parent can refresh the row.
 */
@Component({
  selector: 'app-note-panel',
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="relative text-xs">
      <button
        type="button"
        (click)="toggle()"
        [disabled]="!notesAvailable()"
        class="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-ink-2 hover:text-ink hover:border-edge-2 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        [class]="hasNote() ? 'border-accent/40 bg-accent-subtle/40' : 'border-edge bg-ghost'"
        [attr.aria-expanded]="open()"
        [title]="notesAvailable() ? 'View / edit note' : (notesReason() || 'Notes unavailable')"
      >
        <svg class="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M8 10h8M8 14h5M21 12a9 9 0 0 1-9 9 9 9 0 0 1-4-.94L3 21l1.06-4A9 9 0 1 1 21 12z"/>
        </svg>
        <span>{{ hasNote() ? 'Note' : 'Add note' }}</span>
        @if (hasNote()) {
          <span class="w-1.5 h-1.5 rounded-full bg-accent" aria-hidden="true"></span>
        }
        <svg class="w-3 h-3 shrink-0 transition-transform" [class.rotate-180]="open()" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6"/>
        </svg>
      </button>

      @if (open()) {
        <div class="absolute right-0 z-10 mt-2 w-72 rounded-md border border-edge bg-panel p-3 shadow-lg space-y-3">

          @if (hasNote()) {
            <div class="text-ink-3">
              Last edited by <span class="font-medium text-ink-2">{{ pr().note?.author }}</span>
              · {{ pr().note?.updatedAt | date: 'medium' }}
            </div>
          }

          <textarea
            [id]="'note-' + prId()"
            [value]="draft()"
            (input)="onDraft($event)"
            rows="3"
            placeholder="Why is this PR blocked / waiting? Add context for the team…"
            aria-label="Note text"
            class="w-full bg-ghost border border-edge rounded-md px-2.5 py-2 text-ink placeholder:text-ink-3 focus:ring-2 focus:ring-accent focus:outline-none transition"
          ></textarea>

          @if (error()) {
            <p class="text-rose-400">{{ error() }}</p>
          }

          <div class="flex items-center justify-between">
            @if (hasNote()) {
              <button
                type="button"
                (click)="remove()"
                [disabled]="busy()"
                class="px-2.5 py-1.5 rounded-md border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {{ deleting() ? 'Deleting…' : 'Delete' }}
              </button>
            } @else {
              <span></span>
            }
            <button
              type="button"
              (click)="save()"
              [disabled]="busy() || draft().trim() === '' || draft().trim() === (pr().note?.body ?? '')"
              class="px-3 py-1.5 bg-accent text-white font-medium rounded-md hover:bg-accent-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {{ saving() ? 'Saving…' : hasNote() ? 'Update' : 'Save' }}
            </button>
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

  noteChange = output<PrNote | null>();

  open = signal(false);
  draft = signal('');
  saving = signal(false);
  deleting = signal(false);
  error = signal<string | null>(null);

  hasNote = computed(() => this.pr().note != null);
  busy = computed(() => this.saving() || this.deleting());
  prId = computed(() => `${this.pr().repo}-${this.pr().number}`);

  private key(): string {
    const pr = this.pr();
    return noteKey(pr.owner, pr.repo, pr.number);
  }

  toggle(): void {
    const next = !this.open();
    if (next) {
      this.draft.set(this.pr().note?.body ?? '');
      this.error.set(null);
    }
    this.open.set(next);
  }

  onDraft(event: Event): void {
    this.draft.set((event.target as HTMLTextAreaElement).value);
  }

  async save(): Promise<void> {
    const body = this.draft().trim();
    if (body === '') return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const note = await this.notes.upsertNote(this.notesRepo(), this.key(), body, this.token());
      this.noteChange.emit(note);
      this.open.set(false);
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Failed to save note.');
    } finally {
      this.saving.set(false);
    }
  }

  async remove(): Promise<void> {
    this.deleting.set(true);
    this.error.set(null);
    try {
      await this.notes.deleteNote(this.notesRepo(), this.key(), this.token());
      this.noteChange.emit(null);
      this.draft.set('');
      this.open.set(false);
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Failed to delete note.');
    } finally {
      this.deleting.set(false);
    }
  }
}

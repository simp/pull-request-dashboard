import { Injectable } from '@angular/core';
import { NotesFile, PrNote } from '../models/pull-request.model';

/** Outcome of loading notes.json from the dashboard's notes repo. */
export interface NotesLoad {
  /** False if the notes repo doesn't exist / isn't readable — notes stay disabled. */
  available: boolean;
  /** PR key ("owner/repo#N") -> note. */
  byKey: Map<string, PrNote>;
  /** Human-readable reason when unavailable. */
  reason?: string;
}

const NOTES_PATH = 'notes.json';

/**
 * Shared quick-notes for PRs, stored as a single `notes.json` in the dashboard's
 * repo (no per-PR issues). A note is one entry keyed by "owner/repo#N"; editing
 * replaces it and deleting removes it. Reads only need the repo to be readable;
 * writes need a token with Contents:write on the notes repo.
 *
 * The service caches the file's blob SHA between edits so updates are atomic
 * commits; on a stale-SHA conflict (409) it reloads once and retries.
 */
@Injectable({ providedIn: 'root' })
export class NotesService {
  private readonly base = 'https://api.github.com';

  /** Per-repo cache of the parsed file + its blob SHA (null = file absent). */
  private cache = new Map<string, { notes: Record<string, PrNote>; sha: string | null }>();
  private viewerLogin: string | null = null;

  private splitRepo(notesRepo: string): { owner: string; repo: string } | null {
    const parts = notesRepo.trim().split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    return { owner: parts[0], repo: parts[1] };
  }

  private readHeaders(token: string): HeadersInit {
    return { Accept: 'application/vnd.github+json', Authorization: `token ${token}` };
  }

  private writeHeaders(token: string): HeadersInit {
    return { ...this.readHeaders(token), 'Content-Type': 'application/json' };
  }

  /** Load notes.json, populating the cache. */
  async loadAll(notesRepo: string, token: string): Promise<NotesLoad> {
    const target = this.splitRepo(notesRepo);
    if (!target) {
      return { available: false, byKey: new Map(), reason: `Invalid notes repo "${notesRepo}".` };
    }

    // Confirm the repo exists (distinguishes "no repo" from "no notes file yet").
    const repoRes = await fetch(`${this.base}/repos/${target.owner}/${target.repo}`, {
      headers: this.readHeaders(token),
    });
    if (repoRes.status === 404) {
      return {
        available: false,
        byKey: new Map(),
        reason: `Notes repo "${notesRepo}" not found — notes are disabled until it exists.`,
      };
    }
    if (!repoRes.ok) {
      return { available: false, byKey: new Map(), reason: `Could not read notes repo: ${repoRes.status}.` };
    }

    const fileRes = await fetch(
      `${this.base}/repos/${target.owner}/${target.repo}/contents/${NOTES_PATH}`,
      { headers: this.readHeaders(token) },
    );

    if (fileRes.status === 404) {
      // Repo exists but no notes yet — writable, just empty.
      this.cache.set(notesRepo, { notes: {}, sha: null });
      return { available: true, byKey: new Map() };
    }
    if (!fileRes.ok) {
      return { available: false, byKey: new Map(), reason: `Could not read notes.json: ${fileRes.status}.` };
    }

    const payload = (await fileRes.json()) as { content: string; sha: string };
    const notes = this.parseFile(payload.content);
    this.cache.set(notesRepo, { notes, sha: payload.sha });
    return { available: true, byKey: new Map(Object.entries(notes)) };
  }

  /** Create or replace a PR's note. Returns the saved note. Needs write access. */
  async upsertNote(
    notesRepo: string,
    key: string,
    body: string,
    token: string,
  ): Promise<PrNote> {
    const author = await this.resolveViewer(token);
    const note: PrNote = { body, author, updatedAt: new Date().toISOString() };
    await this.mutate(notesRepo, token, `Update note for ${key}`, (notes) => {
      notes[key] = note;
    });
    return note;
  }

  /** Delete a PR's note. No-op if it doesn't exist. Needs write access. */
  async deleteNote(notesRepo: string, key: string, token: string): Promise<void> {
    await this.mutate(notesRepo, token, `Delete note for ${key}`, (notes) => {
      delete notes[key];
    });
  }

  /**
   * Apply `edit` to the notes map and commit it. Retries once on a stale-SHA
   * conflict by reloading the freshest file first.
   */
  private async mutate(
    notesRepo: string,
    token: string,
    message: string,
    edit: (notes: Record<string, PrNote>) => void,
  ): Promise<void> {
    const target = this.splitRepo(notesRepo);
    if (!target) throw new Error(`Invalid notes repo "${notesRepo}".`);

    for (let attempt = 0; attempt < 2; attempt++) {
      const current = this.cache.get(notesRepo) ?? { notes: {}, sha: null };
      const notes = { ...current.notes };
      edit(notes);

      const url = `${this.base}/repos/${target.owner}/${target.repo}/contents/${NOTES_PATH}`;
      const res = await fetch(url, {
        method: 'PUT',
        headers: this.writeHeaders(token),
        body: JSON.stringify({
          message,
          content: this.toBase64(JSON.stringify({ notes } satisfies NotesFile, null, 2) + '\n'),
          ...(current.sha ? { sha: current.sha } : {}),
        }),
      });

      if (res.ok) {
        const result = (await res.json()) as { content: { sha: string } };
        this.cache.set(notesRepo, { notes, sha: result.content.sha });
        return;
      }
      if (res.status === 409 && attempt === 0) {
        // Someone else committed first — reload the latest and retry.
        await this.loadAll(notesRepo, token);
        continue;
      }
      throw new Error(await this.writeError(res));
    }
  }

  private async resolveViewer(token: string): Promise<string> {
    if (this.viewerLogin) return this.viewerLogin;
    try {
      const res = await fetch(`${this.base}/user`, { headers: this.readHeaders(token) });
      if (res.ok) {
        const user = (await res.json()) as { login: string };
        this.viewerLogin = user.login;
        return user.login;
      }
    } catch {
      /* fall through */
    }
    return 'unknown';
  }

  private parseFile(base64: string): Record<string, PrNote> {
    try {
      const parsed = JSON.parse(this.fromBase64(base64)) as Partial<NotesFile>;
      return parsed.notes ?? {};
    } catch {
      return {};
    }
  }

  private async writeError(res: Response): Promise<string> {
    if (res.status === 403 || res.status === 404) {
      return (
        'Could not save the note. Your token needs Contents:write access to the ' +
        'notes repo (a read-only token can view notes but not add or delete them).'
      );
    }
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) return body.message;
    } catch {
      /* non-JSON body */
    }
    return `Save failed: ${res.status}`;
  }

  // UTF-8-safe base64 (btoa/atob only handle Latin-1).
  private toBase64(s: string): string {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  }

  private fromBase64(b64: string): string {
    const bin = atob(b64.replace(/\s/g, ''));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
}

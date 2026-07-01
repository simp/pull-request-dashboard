import { Injectable } from '@angular/core';
import { formatNoteTitle, parseNoteTitle } from './pr-derive';
import {
  GitHubIssue,
  GitHubIssueComment,
  NoteEntry,
  PrNoteRef,
  PrNoteThread,
} from '../models/pull-request.model';

/** Outcome of loading all note threads from the dashboard's notes repo. */
export interface NotesLoad {
  /** False if the notes repo doesn't exist / isn't readable — notes stay disabled. */
  available: boolean;
  /** noteKey ("owner/repo#number") -> pointer to that PR's tracking issue. */
  byKey: Map<string, PrNoteRef>;
  /** Human-readable reason when unavailable. */
  reason?: string;
}

/**
 * Shared notes, stored as GitHub Issues in the dashboard's own repo. Each PR's
 * notes live in one tracking issue titled `note: owner/repo#N` (labelled
 * `pr-note`); the issue body is the first note and each comment is a further
 * note. Reads only need the notes repo to be public/readable; writes need a
 * token with Issues:write on that repo.
 *
 * Threads are identified by title prefix (not the label) so reads stay correct
 * even if the label was never created — the label is applied best-effort purely
 * so the issues are easy to browse on GitHub.
 */
@Injectable({ providedIn: 'root' })
export class NotesService {
  private readonly base = 'https://api.github.com';
  private readonly label = 'pr-note';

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

  /** Load every note thread in the notes repo, keyed by PR. */
  async loadAll(notesRepo: string, token: string): Promise<NotesLoad> {
    const target = this.splitRepo(notesRepo);
    if (!target) {
      return { available: false, byKey: new Map(), reason: `Invalid notes repo "${notesRepo}".` };
    }
    const byKey = new Map<string, PrNoteRef>();
    for (let page = 1; page <= 10; page++) {
      const url =
        `${this.base}/repos/${target.owner}/${target.repo}/issues` +
        `?state=all&per_page=100&page=${page}`;
      const res = await fetch(url, { headers: this.readHeaders(token) });
      if (res.status === 404) {
        return {
          available: false,
          byKey: new Map(),
          reason: `Notes repo "${notesRepo}" not found — notes are disabled until it exists.`,
        };
      }
      if (!res.ok) {
        return { available: false, byKey: new Map(), reason: `Could not read notes: ${res.status}.` };
      }
      const issues = (await res.json()) as GitHubIssue[];
      for (const issue of issues) {
        if (issue.pull_request) continue; // the issues endpoint also returns PRs
        const parsed = parseNoteTitle(issue.title);
        if (!parsed) continue;
        byKey.set(parsed.key, {
          issueNumber: issue.number,
          issueUrl: issue.html_url,
          noteCount: 1 + (issue.comments ?? 0),
        });
      }
      if (issues.length < 100) break;
    }
    return { available: true, byKey };
  }

  /** Load a single PR's full note thread (issue body + comments). */
  async loadThread(notesRepo: string, issueNumber: number, token: string): Promise<PrNoteThread> {
    const target = this.splitRepo(notesRepo);
    if (!target) throw new Error(`Invalid notes repo "${notesRepo}".`);

    const issue = await this.getJson<GitHubIssue>(
      `${this.base}/repos/${target.owner}/${target.repo}/issues/${issueNumber}`,
      token,
    );
    const comments = await this.getJson<GitHubIssueComment[]>(
      `${this.base}/repos/${target.owner}/${target.repo}/issues/${issueNumber}/comments?per_page=100`,
      token,
    );

    const entries: NoteEntry[] = [];
    if (issue.body && issue.body.trim()) {
      entries.push({
        author: issue.user?.login ?? 'unknown',
        body: issue.body,
        createdAt: issue.created_at,
        url: issue.html_url,
      });
    }
    for (const c of comments) {
      entries.push({
        author: c.user?.login ?? 'unknown',
        body: c.body,
        createdAt: c.created_at,
        url: c.html_url,
      });
    }
    return { issueNumber, issueUrl: issue.html_url, entries };
  }

  /**
   * Add a note for a PR. Creates the tracking issue on the first note, otherwise
   * appends a comment. Returns the updated pointer. Requires a write-scoped token.
   */
  async addNote(
    notesRepo: string,
    pr: { owner: string; repo: string; number: number; title: string; html_url: string },
    existing: PrNoteRef | null,
    body: string,
    token: string,
  ): Promise<PrNoteRef> {
    const target = this.splitRepo(notesRepo);
    if (!target) throw new Error(`Invalid notes repo "${notesRepo}".`);

    if (existing) {
      await this.post(
        `${this.base}/repos/${target.owner}/${target.repo}/issues/${existing.issueNumber}/comments`,
        { body },
        token,
      );
      return { ...existing, noteCount: existing.noteCount + 1 };
    }

    await this.ensureLabel(target.owner, target.repo, token);
    const issueBody =
      `${body}\n\n---\n_Note thread for PR ${pr.owner}/${pr.repo}#${pr.number}: ${pr.html_url}_`;
    const created = await this.post<GitHubIssue>(
      `${this.base}/repos/${target.owner}/${target.repo}/issues`,
      {
        title: formatNoteTitle(pr.owner, pr.repo, pr.number),
        body: issueBody,
        labels: [this.label],
      },
      token,
    );
    return { issueNumber: created.number, issueUrl: created.html_url, noteCount: 1 };
  }

  /** Create the `pr-note` label if missing. Best-effort — never throws. */
  private async ensureLabel(owner: string, repo: string, token: string): Promise<void> {
    try {
      const res = await fetch(`${this.base}/repos/${owner}/${repo}/labels`, {
        method: 'POST',
        headers: this.writeHeaders(token),
        body: JSON.stringify({
          name: this.label,
          color: 'fbca04',
          description: 'Dashboard note thread for a pull request',
        }),
      });
      // 201 created, 422 already-exists, 403 no-write — all fine to ignore.
      void res;
    } catch {
      /* label is cosmetic; ignore failures */
    }
  }

  private async getJson<T>(url: string, token: string): Promise<T> {
    const res = await fetch(url, { headers: this.readHeaders(token) });
    if (!res.ok) throw new Error(`GET ${url} failed: ${res.status}`);
    return (await res.json()) as T;
  }

  private async post<T>(url: string, payload: unknown, token: string): Promise<T> {
    const res = await fetch(url, {
      method: 'POST',
      headers: this.writeHeaders(token),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let msg = `Write failed: ${res.status}`;
      if (res.status === 403 || res.status === 404) {
        msg =
          'Could not write the note. Your token needs Issues:write access to the ' +
          'notes repo (a read-only token can browse notes but not add them).';
      } else {
        try {
          const body = (await res.json()) as { message?: string };
          if (body.message) msg = body.message;
        } catch {
          /* non-JSON body */
        }
      }
      throw new Error(msg);
    }
    return (await res.json()) as T;
  }
}

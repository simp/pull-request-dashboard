/**
 * Pure helpers for turning raw GitHub PR data into the dashboard's derived
 * fields. Kept free of Angular/HTTP so they can be unit-tested in isolation.
 */

import { GitHubReview, GitHubTeam, GitHubUser, ReviewStatus } from '../models/pull-request.model';

/** Bot logins we collapse behind the "show bots" toggle by default. */
const BOT_LOGIN_RE = /^(?:dependabot|renovate|renovate-bot|github-actions|mergify|codecov)(?:\[bot\])?$/i;

/** True if a PR's author is an automation account rather than a person. */
export function isBotAuthor(user: GitHubUser | null | undefined): boolean {
  if (!user) return false;
  if (user.type === 'Bot') return true;
  const login = user.login ?? '';
  return login.endsWith('[bot]') || BOT_LOGIN_RE.test(login);
}

export interface ReviewSummary {
  status: ReviewStatus;
  hasReviewer: boolean;
  /** Distinct people who submitted a review, plus outstanding review requests. */
  reviewerCount: number;
}

/**
 * Collapse a PR's reviews + outstanding review requests into a single status.
 *
 * Per-reviewer, only the latest APPROVED / CHANGES_REQUESTED counts; a later
 * DISMISSED clears it (mirroring GitHub's own "latest review per user" rule).
 * COMMENTED reviews never override an approval/changes decision but do count as
 * "a reviewer looked at it". Precedence for the headline status:
 * changes_requested > approved > commented > requested > none.
 */
export function deriveReviewStatus(
  reviews: GitHubReview[],
  requestedReviewers: GitHubUser[] | null | undefined,
  requestedTeams: GitHubTeam[] | null | undefined,
): ReviewSummary {
  const latestDecision = new Map<string, 'APPROVED' | 'CHANGES_REQUESTED'>();
  const commenters = new Set<string>();
  const reviewers = new Set<string>();

  for (const review of reviews) {
    const login = review.user?.login;
    if (!login) continue;
    reviewers.add(login);
    switch (review.state) {
      case 'APPROVED':
        latestDecision.set(login, 'APPROVED');
        break;
      case 'CHANGES_REQUESTED':
        latestDecision.set(login, 'CHANGES_REQUESTED');
        break;
      case 'DISMISSED':
        latestDecision.delete(login);
        break;
      case 'COMMENTED':
        commenters.add(login);
        break;
      // PENDING reviews are not yet submitted — ignore.
    }
  }

  const requestedCount =
    (requestedReviewers?.length ?? 0) + (requestedTeams?.length ?? 0);
  const decisions = [...latestDecision.values()];
  const hasChanges = decisions.includes('CHANGES_REQUESTED');
  const hasApproval = decisions.includes('APPROVED');

  let status: ReviewStatus;
  if (hasChanges) status = 'changes_requested';
  else if (hasApproval) status = 'approved';
  else if (commenters.size > 0) status = 'commented';
  else if (requestedCount > 0) status = 'requested';
  else status = 'none';

  return {
    status,
    hasReviewer: reviewers.size > 0 || requestedCount > 0,
    reviewerCount: reviewers.size + requestedCount,
  };
}

// --- Note key <-> issue title mapping ---

/** Stable per-PR key used to look a note thread up by PR. */
export function noteKey(owner: string, repo: string, prNumber: number): string {
  return `${owner}/${repo}#${prNumber}`;
}

/** Title given to the tracking issue that holds a PR's notes. */
export function formatNoteTitle(owner: string, repo: string, prNumber: number): string {
  return `note: ${noteKey(owner, repo, prNumber)}`;
}

const NOTE_TITLE_RE = /^note:\s*([\w.-]+)\/([\w.-]+)#(\d+)\s*$/;

/** Parse a tracking-issue title back into its PR key, or null if it isn't one. */
export function parseNoteTitle(
  title: string,
): { owner: string; repo: string; number: number; key: string } | null {
  const m = NOTE_TITLE_RE.exec(title);
  if (!m) return null;
  const [, owner, repo, num] = m;
  const number = Number(num);
  return { owner, repo, number, key: noteKey(owner, repo, number) };
}

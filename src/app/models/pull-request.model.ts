export type CiStatus = 'success' | 'failure' | 'pending' | 'unknown';

/** Roll-up of a PR's review state, derived from its reviews + requested reviewers. */
export type ReviewStatus = 'approved' | 'changes_requested' | 'commented' | 'requested' | 'none';

export interface GitHubUser {
  login: string;
  avatar_url?: string;
  /** 'Bot' for app/bot accounts (dependabot, renovate, …). */
  type?: string;
}

export interface GitHubTeam {
  name: string;
  slug: string;
}

/**
 * A PR review, as used by the review-status derivation. Populated from GraphQL
 * `latestReviews` (already one entry per reviewer).
 */
export interface GitHubReview {
  id: number;
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING';
  user: GitHubUser | null;
  submitted_at: string | null;
}

// --- Notes (stored as a single notes.json file in the dashboard's repo) ---

/** A quick, shared note attached to one PR. One note per PR; editable + deletable. */
export interface PrNote {
  body: string;
  /** Login of whoever last wrote it. */
  author: string;
  /** ISO timestamp of the last edit. */
  updatedAt: string;
}

/** A pin marking a PR as important; it sorts to the top for everyone. */
export interface PrPin {
  /** Login of whoever pinned it. */
  author: string;
  /** ISO timestamp of when it was pinned. */
  pinnedAt: string;
}

/** Shape of the notes.json file: PR key ("owner/repo#N") -> note / pin. */
export interface NotesFile {
  notes: Record<string, PrNote>;
  pins: Record<string, PrPin>;
}

/** An issue a PR will auto-close (from GitHub's own closing references). */
export interface ClosingIssueRef {
  number: number;
  url: string;
}

/** One fully-derived PR row shown in the dashboard table. */
export interface DashboardPr {
  owner: string;
  repo: string;
  number: number;
  title: string;
  html_url: string;
  author: string;
  isBot: boolean;
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  headSha: string;
  labels: string[];
  ci: CiStatus;
  reviewStatus: ReviewStatus;
  hasReviewer: boolean;
  reviewerCount: number;
  closesIssues: ClosingIssueRef[];
  note: PrNote | null;
  pin: PrPin | null;
  /** True while a row is still being enriched (unused with the GraphQL path,
   * which returns fully-formed rows; kept for template compatibility). */
  loading: boolean;
}

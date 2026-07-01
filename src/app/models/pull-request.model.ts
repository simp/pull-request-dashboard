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

export interface GitHubLabel {
  name: string;
}

export interface CheckRun {
  id: number;
  name: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion:
    | 'success'
    | 'failure'
    | 'neutral'
    | 'cancelled'
    | 'skipped'
    | 'timed_out'
    | 'action_required'
    | null;
  html_url: string;
}

export interface GitHubCheckRunsResponse {
  total_count: number;
  check_runs: CheckRun[];
}

// --- Search (used to discover which repos have open PRs) ---

export interface GitHubIssueSearchItem {
  id: number;
  number: number;
  title: string;
  html_url: string;
  repository_url: string;
  user: GitHubUser;
  created_at: string;
  labels: GitHubLabel[];
}

export interface GitHubSearchIssuesResponse {
  total_count: number;
  incomplete_results: boolean;
  items: GitHubIssueSearchItem[];
}

/**
 * A row from GET /repos/{owner}/{repo}/pulls (list open PRs). The list response
 * carries draft/head.sha/body/user/labels + requested reviewers/teams, so one
 * list call per repo covers bot detection, closing-issue parsing, and the
 * "reviewer requested?" signal. Only reviews + check-runs need a further fetch.
 */
export interface GitHubPullListItem {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  draft: boolean;
  created_at: string;
  updated_at: string;
  user: GitHubUser | null;
  labels: GitHubLabel[];
  head: { sha: string };
  requested_reviewers: GitHubUser[] | null;
  requested_teams: GitHubTeam[] | null;
}

/** A row from GET /repos/{owner}/{repo}/pulls/{n}/reviews. */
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
  /** True while this row's reviews + CI are still being fetched. */
  loading: boolean;
}

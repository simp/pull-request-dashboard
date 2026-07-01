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
  id: number;
  node_id: string;
  url: string;
  name: string;
  color: string;
  description: string | null;
  default: boolean;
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
 * already carries `draft`, `head.sha`, `body`, `user`, `labels`, and the
 * requested reviewers/teams — so one list call per repo covers bot detection,
 * closing-issue parsing, and the "reviewer requested?" signal without any
 * per-PR detail GET. Only reviews + check-runs need a further fetch.
 */
export interface GitHubPullListItem {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  draft: boolean;
  state: string;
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

// --- Notes (stored as GitHub Issues in the dashboard's own repo) ---

/** A GitHub issue as returned by GET /repos/{o}/{r}/issues. */
export interface GitHubIssue {
  number: number;
  title: string;
  html_url: string;
  body: string | null;
  comments: number;
  user: GitHubUser | null;
  created_at: string;
  /** Present on issues; pull requests share the endpoint, so this flags them out. */
  pull_request?: unknown;
}

export interface GitHubIssueComment {
  id: number;
  body: string;
  html_url: string;
  user: GitHubUser | null;
  created_at: string;
}

/** Lightweight pointer to a PR's note thread, attached to each dashboard row. */
export interface PrNoteRef {
  issueNumber: number;
  issueUrl: string;
  /** Total notes = issue body (1) + comments. */
  noteCount: number;
}

/** One note within a thread (the issue body counts as the first note). */
export interface NoteEntry {
  author: string;
  body: string;
  createdAt: string;
  url: string;
}

/** A fully-loaded note thread for one PR. */
export interface PrNoteThread {
  issueNumber: number;
  issueUrl: string;
  entries: NoteEntry[];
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
  closesIssues: number[];
  note: PrNoteRef | null;
  /** True while reviews + CI are still being fetched for this row. */
  loading: boolean;
}

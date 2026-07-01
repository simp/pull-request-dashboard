import { Injectable, inject } from '@angular/core';
import { GitHubSearchService } from './github-search.service';
import { parseClosingIssueRefs } from './issue-links';
import { deriveReviewStatus, isBotAuthor } from './pr-derive';
import {
  CiStatus,
  DashboardPr,
  GitHubCheckRunsResponse,
  GitHubPullListItem,
  GitHubReview,
} from '../models/pull-request.model';

/** Org repos that currently have at least one open PR. */
export interface RepoDiscovery {
  /** "owner/repo" identifiers. */
  repos: { owner: string; repo: string }[];
  /** True if the org-wide PR search hit GitHub's 1000-result cap. */
  incomplete: boolean;
}

/**
 * READ-ONLY GitHub client for enumerating open PRs across an org and enriching
 * each with CI + review state. Mirrors the GET-only posture of the rest of the
 * app: no method here mutates a repository. (Note writes live in NotesService.)
 */
@Injectable({ providedIn: 'root' })
export class PrListService {
  private readonly base = 'https://api.github.com';
  private search = inject(GitHubSearchService);

  private headers(token: string): HeadersInit {
    return { Accept: 'application/vnd.github+json', Authorization: `token ${token}` };
  }

  private async getJson<T>(url: string, token: string): Promise<T> {
    const res = await fetch(url, { headers: this.headers(token) });
    if (!res.ok) throw new Error(`GET ${url} failed: ${res.status}`);
    return (await res.json()) as T;
  }

  /** Find every repo in the org that has an open PR, via the search API. */
  async discoverReposWithOpenPrs(org: string, token: string): Promise<RepoDiscovery> {
    const result = await this.search.fetchAllSearchItems(`org:${org} is:pr is:open`, token);
    const seen = new Map<string, { owner: string; repo: string }>();
    for (const it of result.items) {
      const { owner, repo } = this.parseRepoUrl(it.repository_url);
      if (owner && repo) seen.set(`${owner}/${repo}`, { owner, repo });
    }
    return { repos: [...seen.values()], incomplete: result.incompleteResults };
  }

  /** GET a repo's open PRs (base fields for every open PR, paginated). */
  async listOpenPulls(owner: string, repo: string, token: string): Promise<GitHubPullListItem[]> {
    const all: GitHubPullListItem[] = [];
    for (let page = 1; page <= 5; page++) {
      const url = `${this.base}/repos/${owner}/${repo}/pulls?state=open&per_page=100&page=${page}`;
      const batch = await this.getJson<GitHubPullListItem[]>(url, token);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  }

  /** Build a dashboard row from a PR list item — no further network calls. */
  toBaseRow(owner: string, repo: string, pr: GitHubPullListItem): DashboardPr {
    const closes = parseClosingIssueRefs(`${pr.title}\n${pr.body ?? ''}`, owner, repo);
    return {
      owner,
      repo,
      number: pr.number,
      title: pr.title,
      html_url: pr.html_url,
      author: pr.user?.login ?? 'unknown',
      isBot: isBotAuthor(pr.user),
      isDraft: pr.draft,
      createdAt: pr.created_at,
      updatedAt: pr.updated_at,
      headSha: pr.head.sha,
      labels: (pr.labels ?? []).map((l) => l.name),
      ci: 'unknown',
      // Seed review state from what the list already told us (requested reviewers),
      // then refine once the reviews endpoint is fetched during enrichment.
      reviewStatus:
        (pr.requested_reviewers?.length ?? 0) + (pr.requested_teams?.length ?? 0) > 0
          ? 'requested'
          : 'none',
      hasReviewer:
        (pr.requested_reviewers?.length ?? 0) + (pr.requested_teams?.length ?? 0) > 0,
      reviewerCount:
        (pr.requested_reviewers?.length ?? 0) + (pr.requested_teams?.length ?? 0),
      closesIssues: closes,
      note: null,
      loading: true,
    };
  }

  /** Fetch and derive the review state for one PR. Returns base state on failure. */
  async enrichReviews(
    owner: string,
    repo: string,
    pr: GitHubPullListItem,
    token: string,
  ): Promise<Pick<DashboardPr, 'reviewStatus' | 'hasReviewer' | 'reviewerCount'>> {
    try {
      const reviews = await this.getJson<GitHubReview[]>(
        `${this.base}/repos/${owner}/${repo}/pulls/${pr.number}/reviews?per_page=100`,
        token,
      );
      const summary = deriveReviewStatus(reviews, pr.requested_reviewers, pr.requested_teams);
      return {
        reviewStatus: summary.status,
        hasReviewer: summary.hasReviewer,
        reviewerCount: summary.reviewerCount,
      };
    } catch {
      // On failure, fall back to what the list already told us (requested reviewers).
      const base = this.toBaseRow(owner, repo, pr);
      return {
        reviewStatus: base.reviewStatus,
        hasReviewer: base.hasReviewer,
        reviewerCount: base.reviewerCount,
      };
    }
  }

  /** Read-only CI roll-up for a commit's check runs. */
  async ciForSha(owner: string, repo: string, sha: string, token: string): Promise<CiStatus> {
    try {
      const checks = await this.getJson<GitHubCheckRunsResponse>(
        `${this.base}/repos/${owner}/${repo}/commits/${sha}/check-runs`,
        token,
      );
      return this.aggregateCheckRuns(checks);
    } catch {
      return 'unknown';
    }
  }

  private aggregateCheckRuns(checks: GitHubCheckRunsResponse): CiStatus {
    const runs = checks?.check_runs ?? [];
    if (runs.length === 0) return 'unknown';
    if (runs.some((c) => c.conclusion === 'failure' || c.conclusion === 'timed_out')) return 'failure';
    if (runs.some((c) => c.status === 'in_progress' || c.status === 'queued')) return 'pending';
    if (runs.every((c) => ['success', 'skipped', 'neutral'].includes(c.conclusion ?? ''))) return 'success';
    return 'unknown';
  }

  private parseRepoUrl(url: string): { owner: string | null; repo: string | null } {
    const parts = url.split('/');
    const repo = parts.pop() ?? null;
    const owner = parts.pop() ?? null;
    return { owner, repo };
  }
}

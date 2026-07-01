import { Injectable } from '@angular/core';
import { deriveReviewStatus, isBotAuthor, mapRollupState, noteKey } from './pr-derive';
import { DashboardPr, GitHubReview, PrNote, PrPin } from '../models/pull-request.model';

/** Result of scanning an org's open PRs. */
export interface PrScanResult {
  prs: DashboardPr[];
  /** True if the org has more open PRs than GitHub search will return (1000). */
  incomplete: boolean;
}

// --- GraphQL response shapes (only the fields we request) ---

interface GqlActor {
  login: string;
  __typename: string;
}
interface GqlPrNode {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  author: GqlActor | null;
  repository: { name: string; owner: { login: string } };
  labels: { nodes: { name: string }[] } | null;
  reviewRequests: { totalCount: number } | null;
  latestReviews: { nodes: ({ state: string; author: { login: string } | null } | null)[] } | null;
  commits: {
    nodes: ({ commit: { oid: string; statusCheckRollup: { state: string } | null } } | null)[];
  } | null;
  closingIssuesReferences: { nodes: ({ number: number; url: string } | null)[] } | null;
}
interface GqlSearchResponse {
  search: {
    issueCount: number;
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: (GqlPrNode | null)[];
  };
}

/**
 * One GraphQL query returns everything the dashboard needs per PR — CI rollup,
 * review decision inputs, closing-issue references, author/bot — so scanning the
 * whole org costs ~1 request per 100 PRs instead of ~2 REST calls per PR. It
 * only reads; the sole writer in the app is NotesService (notes.json).
 */
const SEARCH_QUERY = `
  query($q: String!, $after: String) {
    search(query: $q, type: ISSUE, first: 100, after: $after) {
      issueCount
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on PullRequest {
          number
          title
          url
          isDraft
          createdAt
          updatedAt
          author { login __typename }
          repository { name owner { login } }
          labels(first: 20) { nodes { name } }
          reviewRequests(first: 1) { totalCount }
          latestReviews(first: 30) { nodes { state author { login } } }
          commits(last: 1) { nodes { commit { oid statusCheckRollup { state } } } }
          closingIssuesReferences(first: 10) { nodes { number url } }
        }
      }
    }
  }
`;

@Injectable({ providedIn: 'root' })
export class PrListService {
  private readonly endpoint = 'https://api.github.com/graphql';

  /**
   * Scan all open PRs in an org. `notesByKey` supplies any existing note per PR
   * (attached as rows are built); `onPage` is called after each page so the UI
   * can stream results.
   */
  async scanOpenPrs(
    org: string,
    token: string,
    notesByKey: Map<string, PrNote>,
    pinsByKey: Map<string, PrPin>,
    onPage?: (rows: DashboardPr[], issueCount: number) => void,
  ): Promise<PrScanResult> {
    const q = `org:${org} is:pr is:open`;
    const prs: DashboardPr[] = [];
    let after: string | null = null;
    let issueCount = 0;

    // GitHub search caps at 1000 results (10 pages of 100); 12 is a safety bound.
    for (let page = 0; page < 12; page++) {
      const data: GqlSearchResponse = await this.graphql<GqlSearchResponse>(
        SEARCH_QUERY,
        { q, after },
        token,
      );
      issueCount = data.search.issueCount;
      for (const node of data.search.nodes) {
        if (!node || typeof node.number !== 'number') continue;
        prs.push(this.mapNode(node, notesByKey, pinsByKey));
      }
      onPage?.([...prs], issueCount);
      if (!data.search.pageInfo.hasNextPage) break;
      after = data.search.pageInfo.endCursor;
    }

    return { prs, incomplete: issueCount > prs.length };
  }

  private mapNode(
    node: GqlPrNode,
    notesByKey: Map<string, PrNote>,
    pinsByKey: Map<string, PrPin>,
  ): DashboardPr {
    const owner = node.repository.owner.login;
    const repo = node.repository.name;
    const key = noteKey(owner, repo, node.number);

    // Feed GitHub's already-collapsed "latest review per reviewer" into our
    // shared review-status derivation, plus the outstanding request count.
    const reviews: GitHubReview[] = (node.latestReviews?.nodes ?? [])
      .filter((r): r is { state: string; author: { login: string } | null } => !!r)
      .map((r) => ({
        id: 0,
        state: r.state as GitHubReview['state'],
        submitted_at: null,
        user: r.author ? { login: r.author.login } : null,
      }));
    const requestedCount = node.reviewRequests?.totalCount ?? 0;
    const requested = Array.from({ length: requestedCount }, () => ({ login: '' }));
    const review = deriveReviewStatus(reviews, requested, []);

    const commit = node.commits?.nodes?.[0]?.commit;
    const closes = (node.closingIssuesReferences?.nodes ?? [])
      .filter((i): i is { number: number; url: string } => !!i)
      .map((i) => ({ number: i.number, url: i.url }));

    return {
      owner,
      repo,
      number: node.number,
      title: node.title,
      html_url: node.url,
      author: node.author?.login ?? 'unknown',
      isBot: isBotAuthor(
        node.author ? { login: node.author.login, type: node.author.__typename } : null,
      ),
      isDraft: node.isDraft,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
      headSha: commit?.oid ?? '',
      labels: (node.labels?.nodes ?? []).map((l) => l.name),
      ci: mapRollupState(commit?.statusCheckRollup?.state),
      reviewStatus: review.status,
      hasReviewer: review.hasReviewer,
      reviewerCount: review.reviewerCount,
      closesIssues: closes,
      note: notesByKey.get(key) ?? null,
      pin: pinsByKey.get(key) ?? null,
      loading: false,
    };
  }

  private async graphql<T>(query: string, variables: unknown, token: string): Promise<T> {
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) {
      throw new Error(
        res.status === 401
          ? 'GitHub rejected the token (401). Check it has read access to the org.'
          : `GitHub GraphQL request failed: ${res.status}`,
      );
    }
    const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (body.errors?.length) throw new Error(body.errors[0].message);
    if (!body.data) throw new Error('GitHub GraphQL returned no data.');
    return body.data;
  }
}

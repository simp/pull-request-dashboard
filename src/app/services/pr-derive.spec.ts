import {
  deriveReviewStatus,
  formatNoteTitle,
  isBotAuthor,
  noteKey,
  parseNoteTitle,
} from './pr-derive';
import { GitHubReview } from '../models/pull-request.model';

function review(
  login: string | null,
  state: GitHubReview['state'],
): GitHubReview {
  return {
    id: Math.abs(hashCode(`${login}:${state}`)),
    state,
    submitted_at: null,
    user: login ? { login } : null,
  };
}

// deterministic id helper (Math.random is unavailable/undesirable in specs)
function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h << 5) - h + s.charCodeAt(i);
  return h;
}

describe('isBotAuthor', () => {
  it('flags accounts with type Bot', () => {
    expect(isBotAuthor({ login: 'anything', type: 'Bot' })).toBe(true);
  });

  it('flags known bot logins and [bot] suffixes', () => {
    expect(isBotAuthor({ login: 'dependabot[bot]' })).toBe(true);
    expect(isBotAuthor({ login: 'renovate[bot]' })).toBe(true);
    expect(isBotAuthor({ login: 'renovate' })).toBe(true);
    expect(isBotAuthor({ login: 'some-app[bot]' })).toBe(true);
  });

  it('treats humans as non-bots', () => {
    expect(isBotAuthor({ login: 'trevor-vaughan', type: 'User' })).toBe(false);
    expect(isBotAuthor({ login: 'octocat' })).toBe(false);
  });

  it('handles null/undefined authors', () => {
    expect(isBotAuthor(null)).toBe(false);
    expect(isBotAuthor(undefined)).toBe(false);
  });
});

describe('deriveReviewStatus', () => {
  it('returns none with no reviews or requests', () => {
    const r = deriveReviewStatus([], [], []);
    expect(r).toEqual({ status: 'none', hasReviewer: false, reviewerCount: 0 });
  });

  it('reports requested when only reviewers are requested', () => {
    const r = deriveReviewStatus([], [{ login: 'alice' }], []);
    expect(r.status).toBe('requested');
    expect(r.hasReviewer).toBe(true);
    expect(r.reviewerCount).toBe(1);
  });

  it('counts requested teams toward reviewers', () => {
    const r = deriveReviewStatus([], [], [{ name: 'Maintainers', slug: 'maintainers' }]);
    expect(r.status).toBe('requested');
    expect(r.reviewerCount).toBe(1);
  });

  it('reports approved when a reviewer approves', () => {
    const r = deriveReviewStatus([review('alice', 'APPROVED')], [], []);
    expect(r.status).toBe('approved');
    expect(r.hasReviewer).toBe(true);
  });

  it('changes_requested outranks approved from a different reviewer', () => {
    const r = deriveReviewStatus(
      [review('alice', 'APPROVED'), review('bob', 'CHANGES_REQUESTED')],
      [],
      [],
    );
    expect(r.status).toBe('changes_requested');
    expect(r.reviewerCount).toBe(2);
  });

  it('uses the latest decision per reviewer', () => {
    // alice first requested changes, then approved -> approved wins for her
    const r = deriveReviewStatus(
      [review('alice', 'CHANGES_REQUESTED'), { ...review('alice', 'APPROVED'), id: 999 }],
      [],
      [],
    );
    expect(r.status).toBe('approved');
    expect(r.reviewerCount).toBe(1);
  });

  it('DISMISSED clears a prior decision', () => {
    const r = deriveReviewStatus(
      [review('alice', 'APPROVED'), { ...review('alice', 'DISMISSED'), id: 1000 }],
      [],
      [],
    );
    expect(r.status).toBe('none');
    // she still counts as having reviewed
    expect(r.hasReviewer).toBe(true);
    expect(r.reviewerCount).toBe(1);
  });

  it('reports commented when only comments exist', () => {
    const r = deriveReviewStatus([review('alice', 'COMMENTED')], [], []);
    expect(r.status).toBe('commented');
    expect(r.hasReviewer).toBe(true);
  });

  it('ignores reviews with no user', () => {
    const r = deriveReviewStatus([review(null, 'APPROVED')], [], []);
    expect(r.status).toBe('none');
    expect(r.reviewerCount).toBe(0);
  });
});

describe('note key helpers', () => {
  it('builds a stable key and title', () => {
    expect(noteKey('simp', 'pupmod-simp-nfs', 42)).toBe('simp/pupmod-simp-nfs#42');
    expect(formatNoteTitle('simp', 'pupmod-simp-nfs', 42)).toBe(
      'note: simp/pupmod-simp-nfs#42',
    );
  });

  it('round-trips title -> key', () => {
    const parsed = parseNoteTitle('note: simp/pupmod-simp-nfs#42');
    expect(parsed).toEqual({
      owner: 'simp',
      repo: 'pupmod-simp-nfs',
      number: 42,
      key: 'simp/pupmod-simp-nfs#42',
    });
  });

  it('tolerates missing space after the colon', () => {
    expect(parseNoteTitle('note:simp/x#7')?.key).toBe('simp/x#7');
  });

  it('returns null for non-note titles', () => {
    expect(parseNoteTitle('Cleanup for 8.0.0 release')).toBeNull();
    expect(parseNoteTitle('note: not-a-key')).toBeNull();
  });
});

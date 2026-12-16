// The fake platform's pull requests: a small, fixed world a test can rely on. Fictional names throughout (Acme).
// Different states on purpose, so a queue and Focus have something to order: a review waiting on the user, the
// user's own PR with a failing check, a draft, and a PR the user was only mentioned on.

import type { PrKey, PullRequestDetail } from '@prdash/contracts';

export const FAKE_HOST = 'fake.example.test';
export const FAKE_SOURCE = { sourceId: 'fake-1', baseUrl: `https://${FAKE_HOST}` } as const;
export const ME = { platformUserId: 'user-1', login: 'fake-user', kind: 'person' as const };
const SAM = { platformUserId: 'user-2', login: 'sam', kind: 'person' as const };
const ROBIN = { platformUserId: 'user-3', login: 'robin', kind: 'person' as const };

export const scopeOf = (repo: string): string => `fake:${FAKE_HOST}/${repo}`;
export const prKeyOf = (repo: string, number: number): PrKey => `fake:${FAKE_HOST}/${repo}#${number}` as PrKey;

const NOW = 1_700_000_000_000;
const sha = (c: string): string => c.repeat(40);

interface Seed {
  repo: string;
  number: number;
  title: string;
  author: typeof ME;
  draft?: boolean;
  reviewers?: string[];
  checks?: 'success' | 'failure';
  ageMinutes: number;
}

function build(seed: Seed): PullRequestDetail {
  const headSha = sha(String(seed.number % 10));
  const updatedAt = NOW - seed.ageMinutes * 60_000;
  return {
    prKey: prKeyOf(seed.repo, seed.number), platformId: `pr-${seed.number}`, repo: seed.repo, number: seed.number, state: 'open', draft: seed.draft ?? false,
    title: seed.title, body: `${seed.title}.`, author: seed.author, baseRef: 'main', headRef: `feature/${seed.number}`, headSha,
    createdAt: updatedAt - 3_600_000, updatedAt, labels: [],
    reviewers: (seed.reviewers ?? []).map((login) => ({ reviewerRef: login === 'fake-user' ? 'user-1' : login, kind: 'account' as const, login, required: false })),
    threads: [], votes: [],
    checks: [{ name: 'build', state: seed.checks ?? 'success', required: true, revisionId: headSha }],
    policies: [],
    revisions: [{ revisionId: headSha, kind: 'head-sha', sha: headSha, pushedAt: updatedAt - 1_800_000, forcePush: false }],
    files: [{ path: 'src/index.ts', status: 'modified', additions: 12, deletions: 3, revisionId: headSha }],
    workItems: [],
  };
}

export type Reason = 'review-requested' | 'author' | 'mentioned';

/** Each PR with why the user is involved in it. */
export const FAKE_PRS: readonly { detail: PullRequestDetail; reasons: readonly Reason[] }[] = [
  { detail: build({ repo: 'acme/api', number: 1, title: 'Add paging to the orders endpoint', author: SAM, reviewers: ['fake-user'], ageMinutes: 30 }), reasons: ['review-requested'] },
  { detail: build({ repo: 'acme/api', number: 2, title: 'Fix the retry loop in the exporter', author: ME, checks: 'failure', ageMinutes: 90 }), reasons: ['author'] },
  { detail: build({ repo: 'acme/web', number: 7, title: 'Draft: new settings layout', author: ROBIN, draft: true, reviewers: ['fake-user'], ageMinutes: 600 }), reasons: ['review-requested'] },
  { detail: build({ repo: 'acme/web', number: 9, title: 'Rename the header component', author: SAM, ageMinutes: 2_000 }), reasons: ['mentioned'] },
];

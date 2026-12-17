import { describe, expect, it } from 'vitest';
import type { PrKey } from '../src/storage.js';
import type { PullRequestDetail } from '../src/source-connector.js';
import { connectorErrorProblems, involvementHitProblems, pullRequestDetailProblems } from '../src/source-connector-shapes.kit.js';

// The shape checks the connector contract kit runs on every connector's reads (F01 T003). They are plain functions so they
// can be tried on good and bad shapes here, and so a failing kit says which field is wrong.

const me = { platformUserId: 'u1', login: 'priya', kind: 'person' as const };
const good = (): PullRequestDetail => ({
  prKey: 'gh:github.com/acme/api#7' as PrKey, platformId: 'PR_1', repo: 'acme/api', number: 7, state: 'open', draft: false,
  title: 'Add retries', body: 'text', author: me, baseRef: 'main', headRef: 'feature/retries', headSha: 'a'.repeat(40),
  createdAt: 1_700_000_000_000, updatedAt: 1_700_000_100_000, labels: ['bug'],
  reviewers: [{ reviewerRef: 'u2', kind: 'account', login: 'sofia', required: true, requestedAt: 1_700_000_050_000 }],
  threads: [{ platformId: 'T1', kind: 'review', path: 'src/a.ts', line: 3, side: 'head', resolved: false, outdated: false,
    comments: [{ platformId: 'C1', author: me, body: 'hm', createdAt: 1_700_000_060_000 }] }],
  votes: [{ reviewerRef: 'u2', value: 'approved', platformValue: 'APPROVED', votedAt: 1_700_000_070_000, stale: false }],
  checks: [{ name: 'build', state: 'success', required: true, revisionId: 'a'.repeat(40) }],
  policies: [{ name: 'Minimum reviewers', kind: 'min-reviewers', state: 'pending', blocking: true }],
  revisions: [{ revisionId: 'a'.repeat(40), kind: 'head-sha', sha: 'a'.repeat(40), pushedAt: 1_700_000_010_000, forcePush: false }],
  files: [{ path: 'src/a.ts', status: 'modified', additions: 3, deletions: 1, revisionId: 'a'.repeat(40) }],
  workItems: [{ ref: 'acme/api#2', title: 'Retry', state: 'open', tags: [] }],
});

describe('pullRequestDetailProblems', () => {
  it('accepts a well-formed detail', () => {
    expect(pullRequestDetailProblems(good())).toEqual([]);
  });

  it.each([
    ['state', (d: Record<string, unknown>) => { d['state'] = 'OPEN'; }, /state/],
    ['number', (d: Record<string, unknown>) => { d['number'] = 0; }, /number/],
    ['author login', (d: Record<string, unknown>) => { d['author'] = { platformUserId: 'u', login: '', kind: 'person' }; }, /author/],
    ['updatedAt', (d: Record<string, unknown>) => { d['updatedAt'] = Number.NaN; }, /updatedAt/],
    ['labels', (d: Record<string, unknown>) => { d['labels'] = 'bug'; }, /labels/],
    ['a vote value', (d: Record<string, unknown>) => { d['votes'] = [{ reviewerRef: 'u', value: 'ok', platformValue: '1', votedAt: 1, stale: false }]; }, /votes\[0\]\.value/],
    ['a check state', (d: Record<string, unknown>) => { d['checks'] = [{ name: 'b', state: 'green', required: false, revisionId: 'x' }]; }, /checks\[0\]\.state/],
    ['a thread without comments', (d: Record<string, unknown>) => { d['threads'] = [{ platformId: 'T', kind: 'review', resolved: false, outdated: false }]; }, /threads\[0\]\.comments/],
    ['a reviewer kind', (d: Record<string, unknown>) => { d['reviewers'] = [{ reviewerRef: 'r', kind: 'robot', login: 'x', required: false }]; }, /reviewers\[0\]\.kind/],
    ['a file status', (d: Record<string, unknown>) => { d['files'] = [{ path: 'a', status: 'moved', additions: 0, deletions: 0, revisionId: 'x' }]; }, /files\[0\]\.status/],
    ['a revision kind', (d: Record<string, unknown>) => { d['revisions'] = [{ revisionId: 'x', kind: 'commit', sha: 's', pushedAt: 1, forcePush: false }]; }, /revisions\[0\]\.kind/],
    ['a missing array', (d: Record<string, unknown>) => { delete d['policies']; }, /policies/],
  ])('rejects a bad %s and says where', (_name, mutate, where) => {
    const d = good() as unknown as Record<string, unknown>;
    mutate(d);
    const problems = pullRequestDetailProblems(d);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toMatch(where);
  });

  it('accepts a changed file with no line counts (unknown), and rejects one that is not an integer when given', () => {
    const d = good() as unknown as Record<string, unknown>;
    d['files'] = [{ path: 'a', status: 'modified', revisionId: 'x' }, { path: 'b', status: 'added', additions: 0, deletions: 2, revisionId: 'x' }];
    expect(pullRequestDetailProblems(d)).toEqual([]);
    d['files'] = [{ path: 'a', status: 'modified', additions: 1.5, revisionId: 'x' }];
    expect(pullRequestDetailProblems(d).join('\n')).toMatch(/files\[0\]\.additions must be an integer when given/);
  });

  it('rejects something that is not an object', () => {
    expect(pullRequestDetailProblems(null)).toEqual(['the detail is not an object']);
  });
});

describe('involvementHitProblems', () => {
  it('accepts a hit with at least one known reason', () => {
    expect(involvementHitProblems({ prKey: 'gh:github.com/acme/api#7', reasons: ['review-requested', 'mentioned'], updatedAt: 1 })).toEqual([]);
  });
  it('rejects no reasons, an unknown reason and a missing key', () => {
    expect(involvementHitProblems({ prKey: 'x', reasons: [], updatedAt: 1 }).join()).toMatch(/reasons/);
    expect(involvementHitProblems({ prKey: 'x', reasons: ['friend'], updatedAt: 1 }).join()).toMatch(/reasons\[0\]/);
    expect(involvementHitProblems({ reasons: ['author'], updatedAt: 1 }).join()).toMatch(/prKey/);
  });
});

describe('connectorErrorProblems', () => {
  it('accepts an Error with a known code, and a retryAt on a rate limit', () => {
    expect(connectorErrorProblems(Object.assign(new Error('slow down'), { code: 'rate-limited', retryAt: 1_700_000_900_000 }))).toEqual([]);
    expect(connectorErrorProblems(Object.assign(new Error('gone'), { code: 'not-found' }))).toEqual([]);
  });
  it('rejects a plain error, an unknown code and a rate limit with no retry time', () => {
    expect(connectorErrorProblems(new Error('x')).join()).toMatch(/code/);
    expect(connectorErrorProblems(Object.assign(new Error('x'), { code: 'boom' })).join()).toMatch(/code/);
    expect(connectorErrorProblems(Object.assign(new Error('x'), { code: 'rate-limited' })).join()).toMatch(/retryAt/);
    expect(connectorErrorProblems('not an error').join()).toMatch(/Error/);
  });
  it('never lets a credential travel in the message', () => {
    expect(connectorErrorProblems(Object.assign(new Error('Bearer canary-token-do-not-use-0000'), { code: 'unauthorized' }), 'canary-token-do-not-use-0000').join()).toMatch(/credential/);
  });
});

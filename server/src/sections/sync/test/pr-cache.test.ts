import type { InvolvementStore, PrKey, PullRequestDetail, PullRequestStore, ScopeNodeRow, SourceRow } from '@prdash/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../../storage/index.js';
import { createPrCache, PrCacheError, type PrCache } from '../app/pr-cache.js';
import { keepEarlierRevisions, scopeKeyOf } from '../domain/pr-cache.js';

// F01 T014: the PR cache. One PR is normalised and written with its children in one transaction; involvement is a union across
// searches and one row per PR however many find it; a rename or transfer keeps the row and the old key; a force push keeps the
// old revision.

const T0 = Date.UTC(2026, 11, 16, 12);
const SRC = 'gh:github.com';
const ORG = `${SRC}/acme`;
const REPO = `${ORG}/api`;
const key = (n: number, repo = REPO): PrKey => `${repo}#${n}` as PrKey;
const ME = { platformUserId: 'U_me', login: 'me', kind: 'person' as const };
const sha = (c: string): string => c.repeat(40);

const source: SourceRow = { id: SRC, ownerId: 'owner-1', platform: 'github', baseUrl: 'https://github.com', edition: 'github.com', displayName: 'github.com', addedAt: T0, lastDiscoveredAt: T0, access: 'ok' };
const node = (naturalKey: string, level: ScopeNodeRow['level'], parent: string | null, platformId: string): ScopeNodeRow =>
  ({ naturalKey, sourceId: SRC, level, parent, platformId, name: naturalKey.split('/').pop() ?? '', defaultBranch: 'main', archived: false, seenAt: T0, access: 'ok' });

function detail(n: number, over: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    prKey: key(n), platformId: `PR_${n}`, repo: 'acme/api', number: n, state: 'open', draft: false, title: `Change ${n}`, body: '', author: ME, baseRef: 'main', headRef: `f/${n}`, headSha: sha('a'),
    createdAt: T0 - 5000, updatedAt: T0 - 1000, labels: [],
    reviewers: [], threads: [], votes: [], checks: [], policies: [],
    revisions: [{ revisionId: sha('a'), kind: 'head-sha', sha: sha('a'), pushedAt: T0 - 2000, forcePush: false }],
    files: [{ path: 'src/a.ts', status: 'modified', additions: 1, deletions: 0, revisionId: sha('a') }],
    workItems: [],
    ...over,
  };
}

let db: Db;
let cache: PrCache;
let prs: PullRequestStore;
let inv: InvolvementStore;
let now = T0;

beforeEach(async () => {
  now = T0;
  db = openMemoryStorage();
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => now, ulid: () => 'ULID' as never, localDay: () => '2026-12-16' });
  prs = createSqlitePullRequestStore({ db, now: () => now });
  inv = createSqliteInvolvementStore({ db });
  await createSqliteSourceStore({ db }).put(source);
  await createSqliteSourceStore({ db }).putNodes([node(ORG, 'org', null, 'O1'), node(REPO, 'repo', ORG, 'R1'), node(`${ORG}/web`, 'repo', ORG, 'R2')]);
  cache = createPrCache({ unitOfWork: registry.forSection('sync'), stores: { pullRequests: prs, involvement: inv }, now: () => now });
});
afterEach(() => db.close());

describe('the keys a PR carries', () => {
  it('names the repo scope a PR belongs to, on both platforms', () => {
    expect(scopeKeyOf('gh:github.com/acme/api#123' as PrKey)).toBe('gh:github.com/acme/api');
    expect(scopeKeyOf('ado:dev.azure.com/contoso/Payments/ledger!456' as PrKey)).toBe('ado:dev.azure.com/contoso/Payments/ledger');
    expect(scopeKeyOf('ado:tfs.contoso.test/DefaultCollection/Pay ments/ledger!7' as PrKey)).toBe('ado:tfs.contoso.test/DefaultCollection/Pay ments/ledger');
    expect(() => scopeKeyOf('not-a-key' as PrKey)).toThrow(/pull request key/);
  });
});

describe('keeping earlier revisions', () => {
  const rev = (id: string, at: number, force = false) => ({ revisionId: id, kind: 'head-sha' as const, sha: id, pushedAt: at, forcePush: force });

  it('keeps a revision the platform no longer lists, in push order, with its files, and leaves a new one alone', () => {
    const before = detail(1, { revisions: [rev('r1', 10), rev('r2', 20)], files: [{ path: 'a.ts', status: 'added', additions: 1, deletions: 0, revisionId: 'r1' }, { path: 'b.ts', status: 'added', additions: 2, deletions: 0, revisionId: 'r2' }] });
    const after = detail(1, { revisions: [rev('r3', 30, true)], files: [{ path: 'c.ts', status: 'added', additions: 3, deletions: 0, revisionId: 'r3' }] });
    const merged = keepEarlierRevisions(before, after);
    expect(merged.revisions.map((r) => r.revisionId)).toEqual(['r1', 'r2', 'r3']);
    expect(merged.revisions.at(-1)?.forcePush).toBe(true);
    expect(merged.files.map((f) => [f.revisionId, f.path])).toEqual([['r1', 'a.ts'], ['r2', 'b.ts'], ['r3', 'c.ts']]);
  });

  it('takes the platform\'s version of a revision it still lists, files included', () => {
    const before = detail(1, { revisions: [rev('r1', 10)], files: [{ path: 'old.ts', status: 'added', additions: 1, deletions: 0, revisionId: 'r1' }] });
    const after = detail(1, { revisions: [rev('r1', 12)], files: [{ path: 'new.ts', status: 'added', additions: 1, deletions: 0, revisionId: 'r1' }] });
    const merged = keepEarlierRevisions(before, after);
    expect(merged.revisions).toEqual([rev('r1', 12)]);
    expect(merged.files.map((f) => f.path)).toEqual(['new.ts']);
  });

  it('changes nothing for a PR seen for the first time, and does not mutate its inputs', () => {
    const only = detail(1);
    expect(keepEarlierRevisions(undefined, only)).toBe(only);
    const before = detail(1, { revisions: [rev('r1', 10)] });
    const after = detail(1, { revisions: [rev('r2', 20)] });
    keepEarlierRevisions(before, after);
    expect(after.revisions).toHaveLength(1);
    expect(before.revisions).toHaveLength(1);
  });
});

describe('writing a PR', () => {
  it('stores the PR with its children, derives the repo scope, and says it was created', async () => {
    const out = await cache.ingest({ detail: detail(1), sourceId: SRC });
    expect(out).toMatchObject({ prKey: key(1), created: true });
    expect(await prs.get(key(1))).toMatchObject({ sourceId: SRC, scopeKey: REPO, fetchedAt: T0, detail: { title: 'Change 1' } });
  });

  it('writes the PR and its involvement together, or neither', async () => {
    await expect(cache.ingest({ detail: detail(1), sourceId: SRC }, { accountId: 'U_me', reasons: ['author'] }, { inTransaction: () => { throw new Error('stop'); } })).rejects.toThrow('stop');
    expect(await prs.get(key(1))).toBeUndefined();
    expect(await inv.forPr(key(1))).toEqual([]);
  });

  it('refuses a detail that is not a PR, and a PR that belongs to another source, storing nothing', async () => {
    await expect(cache.ingest({ detail: { ...detail(1), state: 'weird' } as never, sourceId: SRC })).rejects.toThrow();
    await expect(cache.ingest({ detail: detail(1, { prKey: 'gh:other.test/acme/api#1' as PrKey }), sourceId: SRC })).rejects.toBeInstanceOf(PrCacheError);
    expect(await prs.list()).toEqual([]);
  });

  it('a second write replaces the children and moves the fetch time, one row throughout', async () => {
    await cache.ingest({ detail: detail(1), sourceId: SRC });
    now += 60_000;
    const out = await cache.ingest({ detail: detail(1, { title: 'Retitled', files: [] }), sourceId: SRC });
    expect(out.created).toBe(false);
    expect(await prs.list()).toHaveLength(1);
    expect(await prs.get(key(1))).toMatchObject({ fetchedAt: now, detail: { title: 'Retitled', files: [] } });
  });

  it('hands the earlier snapshot to a callback that runs in the same transaction, so events can be derived against it', async () => {
    await cache.ingest({ detail: detail(1), sourceId: SRC });
    const seen: (string | undefined)[] = [];
    await cache.ingest({ detail: detail(1, { title: 'Next' }), sourceId: SRC }, undefined, { inTransaction: ({ previous, created }) => { seen.push(previous?.detail.title, String(created)); } });
    expect(seen).toEqual(['Change 1', 'false']);
  });
});

describe('involvement', () => {
  it('is a union across searches: one PR row, one involvement row per reason', async () => {
    await cache.ingest({ detail: detail(1), sourceId: SRC }, { accountId: 'U_me', reasons: ['review-requested'] });
    await cache.ingest({ detail: detail(1), sourceId: SRC }, { accountId: 'U_me', reasons: ['mentioned', 'review-requested'] });
    await cache.ingest({ detail: detail(1), sourceId: SRC }, { accountId: 'U_me', reasons: ['code-owner'] });
    expect(await prs.list()).toHaveLength(1);
    expect((await inv.forPr(key(1))).map((r) => r.reason).sort()).toEqual(['code-owner', 'mentioned', 'review-requested']);
    expect(db.prepare('SELECT count(*) AS n FROM pull_request').get()).toEqual({ n: 1 });
  });

  it('merges the hits of several searches for the same PR before it writes, and keeps when it was first seen', async () => {
    await cache.ingest({ detail: detail(1), sourceId: SRC });
    await cache.ingest({ detail: detail(2), sourceId: SRC });
    const first = await cache.recordInvolvement('U_me', [{ prKey: key(1), reasons: ['review-requested'] }, { prKey: key(1), reasons: ['mentioned'] }, { prKey: key(2), reasons: ['author'] }]);
    expect(first).toEqual({ recorded: 2, uncached: [] });
    now += 300_000;
    await cache.recordInvolvement('U_me', [{ prKey: key(1), reasons: ['review-requested'] }]);
    const rows = await inv.forPr(key(1));
    expect(rows.map((r) => [r.reason, r.firstSeenAt, r.lastSeenAt])).toEqual([['mentioned', T0, T0], ['review-requested', T0, now]]);
  });

  it('skips a hit for a PR that is not cached yet and says which, instead of failing the rest', async () => {
    await cache.ingest({ detail: detail(1), sourceId: SRC });
    const out = await cache.recordInvolvement('U_me', [{ prKey: key(9), reasons: ['author'] }, { prKey: key(1), reasons: ['author'] }]);
    expect(out).toEqual({ recorded: 1, uncached: [key(9)] });
  });

  it('finds a PR under an old key through its alias', async () => {
    await cache.ingest({ detail: detail(1), sourceId: SRC });
    const moved = key(1, `${ORG}/web`);
    await cache.ingest({ detail: detail(1, { prKey: moved, repo: 'acme/web' }), sourceId: SRC }, undefined, { knownAs: key(1) });
    expect(await cache.recordInvolvement('U_me', [{ prKey: key(1), reasons: ['author'] }])).toEqual({ recorded: 1, uncached: [] });
    expect((await inv.forPr(moved)).map((r) => r.reason)).toEqual(['author']);
  });
});

describe('a rename or transfer', () => {
  it('keeps the row, its involvement and the old key, whichever key a link was made under', async () => {
    await cache.ingest({ detail: detail(1, { threads: [{ platformId: 'T1', kind: 'issue', resolved: false, outdated: false, comments: [] }] }), sourceId: SRC }, { accountId: 'U_me', reasons: ['author'] });
    const moved = key(1, `${ORG}/web`);
    now += 1000;
    const out = await cache.ingest({ detail: detail(1, { prKey: moved, repo: 'acme/web', threads: [{ platformId: 'T1', kind: 'issue', resolved: false, outdated: false, comments: [] }] }), sourceId: SRC }, undefined, { knownAs: key(1) });
    expect(out).toMatchObject({ prKey: moved, created: false, movedFrom: key(1) });
    expect(await prs.list()).toHaveLength(1);
    expect((await prs.get(key(1)))?.detail.prKey).toBe(moved); // the old key still resolves
    expect((await prs.get(moved))?.scopeKey).toBe(`${ORG}/web`);
    expect((await inv.forPr(moved)).map((r) => r.reason)).toEqual(['author']);
    expect(await prs.resolve(key(1))).toBe(moved);
  });

  it('finds the earlier snapshot for a renamed PR through the key the cache knew it by', async () => {
    await cache.ingest({ detail: detail(1), sourceId: SRC });
    const seen: string[] = [];
    await cache.ingest({ detail: detail(1, { prKey: key(1, `${ORG}/web`), repo: 'acme/web' }), sourceId: SRC }, undefined, { knownAs: key(1), inTransaction: ({ previous }) => { seen.push(previous?.detail.prKey ?? 'none'); } });
    expect(seen).toEqual([key(1)]);
  });
});

describe('a force push', () => {
  it('keeps the old revision and its files beside the new head', async () => {
    const r1 = { revisionId: sha('1'), kind: 'head-sha' as const, sha: sha('1'), pushedAt: T0 - 9000, forcePush: false };
    const r2 = { revisionId: sha('2'), kind: 'head-sha' as const, sha: sha('2'), pushedAt: T0 - 3000, forcePush: true };
    await cache.ingest({ detail: detail(1, { headSha: sha('1'), revisions: [r1], files: [{ path: 'a.ts', status: 'added', additions: 1, deletions: 0, revisionId: sha('1') }] }), sourceId: SRC });
    await cache.ingest({ detail: detail(1, { headSha: sha('2'), revisions: [r2], files: [{ path: 'b.ts', status: 'added', additions: 1, deletions: 0, revisionId: sha('2') }] }), sourceId: SRC });
    const got = await prs.get(key(1));
    expect(got?.detail.headSha).toBe(sha('2'));
    expect(got?.detail.revisions.map((r) => [r.sha[0], r.forcePush])).toEqual([['1', false], ['2', true]]);
    expect(got?.detail.files.map((f) => f.path)).toEqual(['a.ts', 'b.ts']);
  });
});

describe('reading', () => {
  it('lists PRs through the exclusion filter without deleting anything, so re-including is instant', async () => {
    await cache.ingest({ detail: detail(1), sourceId: SRC });
    await cache.ingest({ detail: detail(2, { prKey: key(2, `${ORG}/web`), repo: 'acme/web' }), sourceId: SRC });
    expect((await cache.list({ visible: (scope) => scope !== `${ORG}/web` })).map((p) => p.prKey)).toEqual([key(1)]);
    expect(await cache.list()).toHaveLength(2);
    expect((await cache.get(key(2, `${ORG}/web`)))?.detail.number).toBe(2);
  });
});

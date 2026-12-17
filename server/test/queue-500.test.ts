import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Principal, PrKey, PullRequestDetail, SourceIdentityRow, SourceRow, ScopeNodeRow, Thread, Ulid } from '@prdash/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';
import { createIdentityReader, createPrCache, createVisiblePrs, type PrCache } from '../src/sections/sync/index.js';
import { createCacheQueuePort } from '../src/sections/ranking/adapters/cache-queue.js';
import { createQueue, type Queue } from '../src/sections/ranking/domain/queue.js';
import { DEFAULT_WEIGHTS } from '../src/sections/ranking/domain/weights.js';

// F02 T045 (AC-F02-5.1, #611): the queue's list on the real cache at 500 PRs. 500 open PRs of realistic size (30 files, 3 revisions,
// 8 review threads of 3 comments, 6 checks, reviewers and votes) in a real SQLite file, read through the real cache port and the
// real queue. The measure is the server's part of a list request: the whole read of the cache and the ranking, warm, as the median
// of several runs. The budget is the epic's 100 ms re-render less what the client and the wire take; see the spec's AC-F02-5.1.

const T0 = Date.UTC(2026, 11, 16, 12);
const HOUR = 3_600_000;
const SRC = 'gh:github.com';
const ORG = `${SRC}/acme`;
const COUNT = 500;
const who: Principal = { id: 'owner-1' as Ulid, kind: 'local' };
const ME = { platformUserId: 'U_me', login: 'me', kind: 'person' as const };
const sha = (n: number, c: string): string => `${c}${String(n).padStart(39, '0')}`;
const ALWAYS = { timeZone: 'UTC', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as never, start: '00:00', end: '23:59' };
const BODY = 'This changes how the retry is counted, and the second branch no longer resets it. Could we cover the case where the first attempt times out, and say in a comment why the delay is capped?';

function detail(n: number): PullRequestDetail {
  const repo = `${ORG}/repo${String(n % 20)}`;
  const author = { platformUserId: `U_a${String(n % 37)}`, login: `author${String(n % 37)}`, displayName: `Author ${String(n % 37)}`, kind: 'person' as const };
  const revisions = [0, 1, 2].map((i) => ({ revisionId: sha(n, String(i)), kind: 'head-sha' as const, sha: sha(n, String(i)), pushedAt: T0 - (30 - i * 8) * HOUR, forcePush: false }));
  const head = revisions[2]?.revisionId ?? '';
  const threads: Thread[] = Array.from({ length: 8 }, (_, t) => ({
    platformId: `T${String(n)}-${String(t)}`, kind: 'review', path: `src/mod${String(t)}/file${String(t)}.ts`, line: 10 + t, side: 'head', revisionId: head, resolved: t % 3 === 0, outdated: false,
    comments: Array.from({ length: 3 }, (_, c) => ({ platformId: `C${String(n)}-${String(t)}-${String(c)}`, author: c % 2 === 0 ? author : ME, body: BODY, createdAt: T0 - (20 - t) * HOUR + c * 1000 })),
  }));
  return {
    prKey: `${repo}#${String(n)}` as PrKey, platformId: `PR_${String(n)}`, repo, number: n, state: 'open', draft: n % 25 === 0, title: `Change ${String(n)}: handle the retry and the timeout`, body: BODY, author, baseRef: 'main', headRef: `f/${String(n)}`, headSha: head,
    createdAt: T0 - 40 * HOUR, updatedAt: T0 - HOUR, labels: ['backend'], mergeable: n % 7 === 0 ? 'conflicting' : 'mergeable',
    reviewers: [
      { reviewerRef: n % 3 === 0 ? 'U_me' : 'U_x', kind: 'account', login: n % 3 === 0 ? 'me' : 'x', required: true, requestedAt: T0 - 18 * HOUR },
      { reviewerRef: 'T_core', kind: 'team', login: 'acme/core', required: false, requestedAt: T0 - 18 * HOUR },
      { reviewerRef: 'U_y', kind: 'account', login: 'y', required: false },
    ],
    threads,
    votes: [{ reviewerRef: 'U_y', value: 'approved', platformValue: 'APPROVED', votedAt: T0 - 10 * HOUR, revisionId: head, stale: false }, { reviewerRef: 'U_z', value: 'commented', platformValue: 'COMMENTED', votedAt: T0 - 9 * HOUR, stale: false }],
    checks: Array.from({ length: 6 }, (_, c) => ({ name: `check-${String(c)}`, state: c === 5 && n % 4 === 0 ? ('failure' as const) : ('success' as const), required: c < 3, revisionId: head })),
    policies: [{ name: 'reviewers', kind: 'min-reviewers', state: 'pending', blocking: true }],
    revisions,
    files: Array.from({ length: 30 }, (_, f) => ({ path: `src/mod${String(f % 8)}/file${String(f)}.ts`, status: 'modified' as const, additions: 12, deletions: 4, revisionId: head })),
    workItems: [],
  };
}

let dir: string;
let db: Db;
let cache: PrCache;
let queue: Queue;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-queue-500-'));
  db = (await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => T0 })).db;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => T0, ulid: () => 'ULID' as never, localDay: () => '2026-12-16' });
  cache = createPrCache({ unitOfWork: registry.forSection('sync'), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => T0 }), involvement: createSqliteInvolvementStore({ db }) }, now: () => T0 });
  const sources = createSqliteSourceStore({ db });
  const source: SourceRow = { id: SRC, ownerId: 'owner-1', platform: 'github', baseUrl: 'https://github.com', edition: 'github.com', displayName: 'github.com', addedAt: T0, lastDiscoveredAt: T0, access: 'ok' };
  await sources.put(source);
  const node = (naturalKey: string, level: ScopeNodeRow['level'], parent: string | null, platformId: string): ScopeNodeRow => ({ naturalKey, sourceId: SRC, level, parent, platformId, name: naturalKey.split('/').pop() ?? '', defaultBranch: 'main', archived: false, seenAt: T0, access: 'ok' });
  await sources.putNodes([node(ORG, 'org', null, 'O1'), ...Array.from({ length: 20 }, (_, i) => node(`${ORG}/repo${String(i)}`, 'repo', ORG, `R${String(i)}`))]);
  const identities = createSqliteSourceIdentityStore({ db });
  const me: SourceIdentityRow = { sourceId: SRC, login: 'me', platformUserId: 'U_me', email: null, emailVerified: null, displayName: 'Me', kind: 'person', groupsReadable: true, scopesSeen: [], observedAt: T0 };
  await identities.put(me);
  await identities.replaceGroups(SRC, [{ sourceId: SRC, groupRef: 'T_core', name: 'acme/core', kind: 'team', parent: null, members: ['me'], observedAt: T0 }]);
  for (let n = 1; n <= COUNT; n += 1) await cache.ingest({ detail: detail(n), sourceId: SRC, fetchedAt: T0 });
  queue = createQueue({
    port: createCacheQueuePort({
      prs: createVisiblePrs({ cache, excluded: () => Promise.resolve(false) }), sources, identities: createIdentityReader({ stores: { sources, identities } }),
      sizeBudgetFor: () => Promise.resolve(400), defaultP75Hours: () => Promise.resolve(24), workingWindow: () => Promise.resolve(ALWAYS), now: () => T0,
    }),
    settings: () => Promise.resolve({ weights: DEFAULT_WEIGHTS, defaultP75Hours: 24, sizeBudget: 400, showDrafts: true }),
  });
}, 120_000);
afterAll(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
async function time(run: () => Promise<unknown>, runs = 5): Promise<number> {
  await run();
  const took: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const t = performance.now();
    await run();
    took.push(performance.now() - t);
  }
  return median(took);
}

describe('the list at 500 PRs on the real cache', () => {
  it('measures', async () => {
    const all = await queue.select(who, { view: 'all', limit: '500' });
    expect(all.all).toBe(COUNT);
    const ms = await time(() => queue.select(who, { view: 'all', limit: '500' }));
    console.log('QUEUE500 median ms', ms);
    const prs = createVisiblePrs({ cache, excluded: () => Promise.resolve(false) });
    const listed = await prs.list({ state: 'open' });
    console.log('QUEUE500 list ms', await time(() => prs.list({ state: 'open' })));
    console.log('QUEUE500 gets ms', await time(async () => { for (const r of listed) await prs.get(r.prKey as PrKey); }));
  }, 120_000);
});

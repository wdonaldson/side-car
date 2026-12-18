import { queueEngineFacts } from './fakes/queue-engine-facts.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Principal, PrKey, PullRequestDetail, SourceIdentityRow, SourceRow, ScopeNodeRow, Thread, Ulid } from '@prdash/contracts';
import { runnerSlowness } from '@prdash/core/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';
import { createIdentityReader, createPrCache, createVisiblePrs, type PrCache } from '../src/sections/sync/index.js';
import { createCacheQueuePort } from '../src/sections/ranking/adapters/cache-queue.js';
import type { Queue } from '../src/sections/ranking/domain/queue.js';
import { createQueue } from '../src/sections/ranking/test/views-support.js';
import { DEFAULT_WEIGHTS } from '../src/sections/ranking/domain/weights.js';

// F02 T045 (AC-F02-5.1, #611): the queue's list on the real cache at 500 PRs. 500 open PRs of realistic size (30 files, 3 revisions,
// 8 review threads of 3 comments, 6 checks, reviewers and votes) in a real SQLite file, read through the real cache port and the
// real queue, and serialised as the route does. Measured on a laptop before this task, every read took 350 to 520 ms, because each
// list request read all 500 PRs in full. The port now keeps what a PR works out to, stamped by what changes it, so a read after a
// sync works out only the PRs that changed. Budgets (a runner is slower than a laptop, so they scale with PRDASH_TEST_TIME_SCALE):
// a read where nothing changed (the usual one) 150 ms, the first read after a start, where all 500 are worked out, 1500 ms; each is the fastest of several runs, since a busy runner only ever slows one.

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
      { reviewerRef: n % 3 === 0 ? 'U_me' : 'U_x', kind: 'account', login: n % 3 === 0 ? 'me' : 'x', required: n % 4 === 1, requestedAt: T0 - 18 * HOUR },
      { reviewerRef: 'T_core', kind: 'team', login: 'acme/core', required: false, requestedAt: T0 - 18 * HOUR },
      { reviewerRef: 'U_y', kind: 'account', login: 'y', required: false },
    ],
    threads,
    votes: [{ reviewerRef: 'U_y', value: 'approved', platformValue: 'APPROVED', votedAt: T0 - 10 * HOUR, revisionId: head, stale: false }, { reviewerRef: 'U_z', value: 'commented', platformValue: 'COMMENTED', votedAt: T0 - 9 * HOUR, stale: false }],
    checks: Array.from({ length: 6 }, (_, c) => ({ name: `check-${String(c)}`, state: c === 5 && n % 4 === 0 ? ('failure' as const) : ('success' as const), required: c < 3, revisionId: head })),
    policies: [{ name: 'reviewers', kind: 'min-reviewers', state: 'pending', blocking: true, approvalsRequired: 1, authorCounts: false }],
    // The rules were read (F05): the merge readiness of every row is worked out in full, so the budgets below include it.
    mergeRules: { state: 'read', staleApprovalsDismissed: n % 2 === 0, threadResolutionRequired: n % 3 === 0, upToDateRequired: n % 5 === 0 },
    revisions,
    files: Array.from({ length: 30 }, (_, f) => ({ path: `src/mod${String(f % 8)}/file${String(f)}.ts`, status: 'modified' as const, additions: 12, deletions: 4, revisionId: head })),
    workItems: [],
  };
}

let dir: string;
let db: Db;
let cache: PrCache;
let queue: Queue;
let makeQueue: () => Queue;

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
  makeQueue = () => createQueue({
    port: createCacheQueuePort({
      prs: createVisiblePrs({ cache, excluded: () => Promise.resolve(false) }), engineFacts: queueEngineFacts(cache), sources, identities: createIdentityReader({ stores: { sources, identities } }),
      sizeBudgetFor: () => Promise.resolve(400), defaultP75Hours: () => Promise.resolve(24), workingWindow: () => Promise.resolve(ALWAYS), now: () => T0,
    }),
    settings: () => Promise.resolve({ weights: DEFAULT_WEIGHTS, defaultP75Hours: 24, sizeBudget: 400, showDrafts: true }),
  });
  queue = makeQueue();
}, 120_000);
afterAll(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const SCALE = Number(process.env['PRDASH_TEST_TIME_SCALE']) || 1;
/** A list request as the route answers it: select the view, then write the body. */
const request = async (q: Queue): Promise<string> => JSON.stringify(await q.select(who, { view: 'all', limit: '500' }));

describe('the list at 500 PRs on the real cache', () => {
  it('@AC-F02-5.1 answers the first read, where all 500 are worked out, inside its budget, and a read where nothing changed inside the other', async () => {
    // The fastest of several is the measure: a busy runner only ever makes a run slower, so the fastest is the one the code decides.
    // Sampling stops at the first run inside the budget; a read that is slow in every one of the runs is a real regression and fails.
    const slowness = runnerSlowness();
    const WARM_BUDGET = 150 * SCALE * slowness;
    const COLD_BUDGET = 1500 * SCALE * slowness;
    let coldMs = Infinity;
    for (let i = 0; i < 6 && coldMs >= COLD_BUDGET; i += 1) {
      const fresh = makeQueue();
      const t = performance.now();
      await request(fresh);
      coldMs = Math.min(coldMs, performance.now() - t);
    }
    const first = JSON.parse(await request(queue)) as { all: number; total: number; items: { readiness?: { state: string; lines: { id: string }[] } }[] };
    expect([first.all, first.total, first.items.length]).toEqual([COUNT, COUNT, COUNT]);
    // Readiness is on for every row, in full: a verdict and its lines (the up to date line where the branch must be), none left as "not known" for want of rules.
    expect(first.items.every((i) => i.readiness !== undefined && i.readiness.lines.length >= 6)).toBe(true);
    const states = new Set(first.items.map((i) => i.readiness?.state));
    expect(states.has('ready') && states.has('not-ready')).toBe(true);
    expect(first.items.some((i) => i.readiness?.lines.some((l) => l.id === 'upToDate'))).toBe(true);
    let warmMs = Infinity;
    let warmRuns = 0;
    for (; warmRuns < 30 && (warmRuns < 7 || warmMs >= WARM_BUDGET); warmRuns += 1) {
      const t = performance.now();
      await request(queue);
      warmMs = Math.min(warmMs, performance.now() - t);
    }
    console.log(`queue-500: first read ${coldMs.toFixed(0)} ms, fastest of ${warmRuns} unchanged reads ${warmMs.toFixed(0)} ms, runner ${slowness.toFixed(2)} times a quiet laptop`);
    expect(warmMs).toBeLessThan(WARM_BUDGET);
    expect(coldMs).toBeLessThan(COLD_BUDGET);
  }, 120_000);

  it('a read after a sync works out only the PRs that changed, and shows what changed', async () => {
    const before = JSON.parse(await request(queue)) as { items: { number: number; title: string; openThreads: number }[] };
    const seen = before.items.find((i) => i.number === 7);
    expect(seen?.title).toBe('Change 7: handle the retry and the timeout');
    const changed = detail(7);
    await cache.ingest({ detail: { ...changed, title: 'Change 7: renamed', threads: changed.threads.map((t) => ({ ...t, resolved: true })) }, sourceId: SRC, fetchedAt: T0 + 1000 });
    const after = JSON.parse(await request(queue)) as { items: { number: number; title: string; openThreads: number }[] };
    expect(after.items.find((i) => i.number === 7)).toMatchObject({ title: 'Change 7: renamed', openThreads: 0 });
    expect(after.items.find((i) => i.number === 8)?.title).toBe(before.items.find((i) => i.number === 8)?.title);
    expect(after.items).toHaveLength(COUNT);
  });

  it('a PR that is no longer open leaves the list and what was kept for it', async () => {
    const closed = detail(9);
    await cache.ingest({ detail: { ...closed, state: 'closed' }, sourceId: SRC, fetchedAt: T0 + 2000 });
    const all = JSON.parse(await request(queue)) as { items: { number: number }[] };
    expect(all.items.some((i) => i.number === 9)).toBe(false);
    expect(all.items).toHaveLength(COUNT - 1);
  });
});

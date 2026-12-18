import type { Principal, PrKey, PullRequestDetail, SourceGroupRow, SourceIdentityRow, SourceRow, ScopeNodeRow, Ulid } from '@prdash/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';
import { createIdentityReader, createPrCache, createVisiblePrs, type PrCache } from '../src/sections/sync/index.js';
import { queueEngineFacts } from './fakes/queue-engine-facts.js';
import { createCacheQueuePort } from '../src/sections/ranking/adapters/cache-queue.js';
import { createQueue } from '../src/sections/ranking/test/views-support.js';
import { queueFacts } from '../src/sections/ranking/adapters/queue-facts.js';
import { READINESS_ROW_FACTS } from '../src/sections/ranking/index.js';
import { createReadinessFactProvider } from '../src/sections/facts/index.js';

// F05 T007 (AC-F05-1.1): the three facts the queue's list reads from its row and `facts.readiness` provides give the same answer, for PRs of each
// kind, and the "Ready to merge" view holds exactly the PRs whose `readiness.ready` is true. The test the retired bridge ids move under.

const T0 = Date.UTC(2026, 11, 16, 12); // a Wednesday, noon UTC
const HOUR = 3_600_000;
const SRC = 'gh:github.com';
const ORG = `${SRC}/acme`;
const REPO = `${ORG}/api`;
const key = (n: number, repo = REPO): PrKey => `${repo}#${n}` as PrKey;
const OTHER = { platformUserId: 'U_sam', login: 'sam', displayName: 'Sam Rivera', kind: 'person' as const };
const who: Principal = { id: 'owner-1' as Ulid, kind: 'local' };
const sha = (c: string): string => c.repeat(40);
// Every hour counts in these tests: the window is open all week.
const ALWAYS = { timeZone: 'UTC', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as never, start: '00:00', end: '23:59' };

const source: SourceRow = { id: SRC, ownerId: 'owner-1', platform: 'github', baseUrl: 'https://github.com', edition: 'github.com', displayName: 'github.com', addedAt: T0, lastDiscoveredAt: T0, access: 'ok' };
const node = (naturalKey: string, level: ScopeNodeRow['level'], parent: string | null, platformId: string): ScopeNodeRow =>
  ({ naturalKey, sourceId: SRC, level, parent, platformId, name: naturalKey.split('/').pop() ?? '', defaultBranch: 'main', archived: false, seenAt: T0, access: 'ok' });
const identity: SourceIdentityRow = { sourceId: SRC, login: 'me', platformUserId: 'U_me', email: null, emailVerified: null, displayName: 'Me', kind: 'person', groupsReadable: true, scopesSeen: [], observedAt: T0 };
const team: SourceGroupRow = { sourceId: SRC, groupRef: 'T_core', name: 'acme/core', kind: 'team', parent: null, members: ['me'], observedAt: T0 };

function detail(n: number, over: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    prKey: key(n), platformId: `PR_${n}`, repo: 'acme/api', number: n, state: 'open', draft: false, title: `Change ${n}`, body: '', author: OTHER, baseRef: 'main', headRef: `f/${n}`, headSha: sha('a'),
    createdAt: T0 - 30 * HOUR, updatedAt: T0 - HOUR, labels: [], mergeable: 'mergeable',
    reviewers: [], threads: [], votes: [], checks: [], policies: [],
    revisions: [{ revisionId: sha('a'), kind: 'head-sha', sha: sha('a'), pushedAt: T0 - 20 * HOUR, forcePush: false }],
    files: [{ path: 'src/a.ts', status: 'modified', additions: 30, deletions: 10, revisionId: sha('a') }],
    workItems: [],
    ...over,
  };
}

let db: Db;
let cache: PrCache;
const excluded = new Set<string>();
const budgets = new Map<string, number>();

const port = () =>
  createCacheQueuePort({
    prs: createVisiblePrs({ cache, excluded: (scope) => Promise.resolve(excluded.has(scope.key)) }),
    engineFacts: queueEngineFacts(cache),
    sources: createSqliteSourceStore({ db }),
    identities: createIdentityReader({ stores: { sources: createSqliteSourceStore({ db }), identities: createSqliteSourceIdentityStore({ db }) } }),
    sizeBudgetFor: (_who, scopeKey) => Promise.resolve(budgets.get(scopeKey) ?? 400),
    defaultP75Hours: () => Promise.resolve(24),
    workingWindow: () => Promise.resolve(ALWAYS),
    now: () => T0,
  });
const put = (d: PullRequestDetail) => cache.ingest({ detail: d, sourceId: SRC, fetchedAt: T0 });
const rows = async () => port().list(who);

beforeEach(async () => {
  excluded.clear();
  budgets.clear();
  db = openMemoryStorage();
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => T0, ulid: () => 'ULID' as never, localDay: () => '2026-12-16' });
  cache = createPrCache({ unitOfWork: registry.forSection('sync'), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => T0 }), involvement: createSqliteInvolvementStore({ db }) }, now: () => T0 });
  await createSqliteSourceStore({ db }).put(source);
  await createSqliteSourceStore({ db }).putNodes([node(ORG, 'org', null, 'O1'), node(REPO, 'repo', ORG, 'R1'), node(`${ORG}/web`, 'repo', ORG, 'R2')]);
  await createSqliteSourceIdentityStore({ db }).put(identity);
  await createSqliteSourceIdentityStore({ db }).replaceGroups(SRC, [team]);
});
afterEach(() => db.close());


const ids = [...READINESS_ROW_FACTS];
const green = [{ name: 'ci', state: 'success' as const, required: true, revisionId: sha('a') }];
const red = [{ name: 'ci', state: 'failure' as const, required: true, revisionId: sha('a') }];
const approved = (ref: string) => ({ reviewerRef: ref, value: 'approved' as const, platformValue: 'APPROVED', votedAt: T0 - HOUR, stale: false });
const read = { mergeRules: { state: 'read' as const } };

describe('the row and the readiness provider agree', () => {
  it('gives each retired fact the same value from the queue row as from facts.readiness, and "Ready to merge" is its ready PRs', async () => {
    await put(detail(1, { ...read, checks: green }));
    await put(detail(2, { ...read, checks: red }));
    await put(detail(3, { ...read, checks: green, mergeable: 'conflicting' }));
    await put(detail(4, { ...read, checks: [] }));
    await put(detail(5, { checks: green }));
    await put(detail(6, { ...read, checks: green, draft: true }));
    await put(detail(7, { ...read, checks: green, policies: [{ name: 'min', kind: 'min-reviewers', state: 'pending', blocking: true, approvalsRequired: 1 }] }));
    await put(detail(8, { ...read, checks: green, votes: [approved('U_x')], policies: [{ name: 'min', kind: 'min-reviewers', state: 'satisfied', blocking: true, approvalsRequired: 1 }] }));
    await put(detail(9, { ...read, checks: [{ name: 'ci', state: 'pending' as const, required: true, revisionId: sha('a') }] }));
    await put(detail(10, { ...read, mergeable: 'unknown', checks: green }));

    const provider = createReadinessFactProvider({ prs: cache });
    const readyByProvider: number[] = [];
    for (const r of await rows()) {
      const into = new Map<string, unknown>();
      await provider.provide(r.prKey as PrKey, who, into);
      const fromRow = queueFacts(r);
      for (const id of ids) expect(fromRow.get(id), `${String(r.number)} ${id}`).toEqual(into.get(id) ?? 'unknown');
      if (into.get('readiness.ready') === true) readyByProvider.push(r.number);
    }
    const page = await createQueue({ port: port() }).select(who, { view: 'ready', limit: '500' });
    expect(page.items.map((i) => i.number).sort((a, b) => a - b)).toEqual(readyByProvider.sort((a, b) => a - b));
    // The cases are not all one answer: some are ready, and some are not.
    expect(readyByProvider.length).toBeGreaterThan(0);
    expect(readyByProvider.length).toBeLessThan(10);
  });
});

import { loadBuiltinPack } from '../src/sections/criteria/index.js';
import { queueEngineFacts } from './fakes/queue-engine-facts.js';
import type { Criterion, Principal, PrKey, PullRequestDetail, SourceGroupRow, SourceIdentityRow, SourceRow, ScopeNodeRow, Ulid } from '@prdash/contracts';
import { createLoggerFactory, memoryDestination } from '@prdash/core';
import { QueueItem } from '@prdash/shared';
import { Value } from '@sinclair/typebox/value';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';
import { createIdentityReader, createPrCache, createVisiblePrs, type PrCache } from '../src/sections/sync/index.js';
import { createCacheQueuePort } from '../src/sections/ranking/adapters/cache-queue.js';
import { createQueue, selectQueue } from '../src/sections/ranking/test/views-support.js';
import { DEFAULT_WEIGHTS } from '../src/sections/ranking/domain/weights.js';

// F02 T020 to T022: the real read port over the real PR cache. It works out what the cache holds and marks the rest unknown.

const T0 = Date.UTC(2026, 11, 16, 12); // a Wednesday, noon UTC
const HOUR = 3_600_000;
const SRC = 'gh:github.com';
const ORG = `${SRC}/acme`;
const REPO = `${ORG}/api`;
const key = (n: number, repo = REPO): PrKey => `${repo}#${n}` as PrKey;
const ME = { platformUserId: 'U_me', login: 'me', kind: 'person' as const };
const OTHER = { platformUserId: 'U_sam', login: 'sam', displayName: 'Sam Rivera', kind: 'person' as const };
const BOT = { platformUserId: 'U_bot', login: 'build-bot[bot]', kind: 'bot' as const };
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
    // Said to be none, so the provenance detectors can judge: an absent list is unknown, and the author type with it.
    assignees: [],
    commitTrailers: [],
    ...over,
  };
}

/** A PR without a list the platform did not give (absent is unknown, an empty list is none). */
function without(d: PullRequestDetail, field: 'assignees' | 'commitTrailers'): PullRequestDetail {
  const { [field]: _gone, ...rest } = d;
  void _gone;
  return rest;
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
const row = async (n: number) => {
  const r = (await rows()).find((x) => x.number === n);
  if (r === undefined) throw new Error(`PR ${n} is not in the queue`);
  return r;
};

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

describe('what the cache holds becomes a queue row', () => {
  it('is a valid queue item with the address, the organisation, the size and the wait, in working hours', async () => {
    await put(detail(1, { reviewers: [{ reviewerRef: 'U_me', kind: 'account', login: 'me', required: true, requestedAt: T0 - 6 * HOUR }] }));
    const r = await row(1);
    const { facts, files, searchText, ...item } = r;
    void facts;
    void files;
    void searchText;
    expect(Value.Check(QueueItem, item), [...Value.Errors(QueueItem, item)].map((e) => `${e.path} ${e.message}`).join('; ')).toBe(true);
    expect(r).toMatchObject({ source: 'github', org: 'acme', repo: 'acme/api', number: 1, url: 'https://github.com/acme/api/pull/1', author: { kind: 'human', name: 'Sam Rivera' }, size: { added: 30, deleted: 10, files: 1, budget: 400 }, p75Hours: 24, p75From: 'default' });
    expect(r.waitHours).toBe(6);
  });

  it('counts a wait only inside the active window', async () => {
    const weekdays = createCacheQueuePort({ ...(portDeps()), workingWindow: () => Promise.resolve({ timeZone: 'UTC', days: ['mon', 'tue', 'wed', 'thu', 'fri'] as never, start: '09:00', end: '17:00' }) });
    await put(detail(2, { reviewers: [{ reviewerRef: 'U_me', kind: 'account', login: 'me', required: false, requestedAt: T0 - 24 * HOUR }] }));
    // Noon Tuesday to noon Wednesday: five hours left on Tuesday, three on Wednesday morning.
    expect((await weekdays.list(who))[0]?.waitHours).toBe(8);
  });

  it('says what it does not know: replies, new commits, approvals needed, AI; never a number or a good state', async () => {
    await put(detail(3));
    expect(await row(3)).toMatchObject({ repliesWaiting: 'unknown', newCommits: 'unknown', approvals: { have: 0, need: 'unknown' }, ai: { state: 'not-run' } });
  });

  it('takes the risk tier from facts.risk, with the rule that gave it and the path it matched on (F04 T014, AC-F04-3.1)', async () => {
    await put(detail(60, { files: [{ path: 'src/a.ts', status: 'modified', additions: 3, deletions: 1, revisionId: sha('a') }] }));
    await put(detail(61, { files: [{ path: 'docs/a.md', status: 'modified', additions: 3, deletions: 1, revisionId: sha('a') }] }));
    expect(await row(60)).toMatchObject({ risk: 'medium', riskFrom: 'Medium: source or manifest changes' });
    expect(await row(61)).toMatchObject({ risk: 'low', riskFrom: 'Low: docs, tests and lockfiles only' });
  });

  it('says the risk is unknown, never low, when no risk rule applies, and follows a change to the criteria', async () => {
    const facts = queueEngineFacts(cache, { criteria: () => [] });
    const none = createCacheQueuePort({ ...portDeps(), engineFacts: facts });
    await put(detail(62));
    expect((await none.list(who)).find((r) => r.number === 62)).toMatchObject({ risk: 'unknown', riskFrom: expect.stringContaining('no risk rule') });
    const rules = loadBuiltinPack().criteria;
    let inForce: readonly Criterion[] = [];
    const live = queueEngineFacts(cache, { criteria: () => inForce });
    const port2 = createCacheQueuePort({ ...portDeps(), engineFacts: live });
    expect((await port2.list(who)).find((r) => r.number === 62)?.risk).toBe('unknown');
    inForce = rules;
    // Nothing about the PR changed, so the kept row stands until the criteria say they changed.
    expect((await port2.list(who)).find((r) => r.number === 62)?.risk).toBe('unknown');
    live.changed();
    expect((await port2.list(who)).find((r) => r.number === 62)?.risk).toBe('medium');
  });

  it('reads the checks of the newest revision from the readiness: the required ones, "none" when nothing is required', async () => {
    const check = (state: 'success' | 'failure' | 'pending', required: boolean, revisionId = sha('a')) => ({ name: `c-${state}-${String(required)}`, state, required, revisionId });
    const read = { mergeRules: { state: 'read' as const } };
    await put(detail(4, read));
    await put(detail(5, { ...read, checks: [check('success', true), check('failure', false)] }));
    await put(detail(6, { ...read, checks: [check('success', true), check('failure', true)] }));
    await put(detail(7, { ...read, checks: [check('success', true), check('pending', true)] }));
    await put(detail(8, { ...read, checks: [check('failure', true, sha('0'))] }));
    expect(await Promise.all([4, 5, 6, 7, 8].map(async (n) => (await row(n)).checks))).toEqual(['none', 'pass', 'fail', 'running', 'none']);
  });

  it('says the checks are not known when the rules for the branch were not read, and not "none"', async () => {
    const c = { name: 'ci', state: 'success' as const, required: false, revisionId: sha('a') };
    await put(detail(40, { checks: [c] }));
    await put(detail(41, { checks: [c], mergeRules: { state: 'unreadable', cause: 'no-access' } }));
    expect(await Promise.all([40, 41].map(async (n) => (await row(n)).checks))).toEqual(['unknown', 'unknown']);
  });

  it('reads approvals and the need from the platform\'s rules, and a repository with no required checks is ready when nothing is against it', async () => {
    const vote = { reviewerRef: 'U_a', value: 'approved' as const, platformValue: 'approved', votedAt: 1, stale: false };
    await put(detail(42, { mergeRules: { state: 'read' }, votes: [vote], policies: [{ name: '1 approving review', kind: 'min-reviewers', state: 'satisfied', blocking: true, approvalsRequired: 1 }] }));
    await put(detail(43, { mergeRules: { state: 'read' } }));
    await put(detail(44, { mergeRules: { state: 'partial', cause: 'no-access' } }));
    expect(await row(42)).toMatchObject({ approvals: { have: 1, need: 1 }, checks: 'none', readiness: { state: 'ready' } });
    expect(await row(43)).toMatchObject({ approvals: { have: 0, need: 0 }, readiness: { state: 'ready' } });
    expect((await row(44)).readiness?.state).toBe('unknown');
    const { views } = await createQueue({ port: port() }).select(who, {});
    expect(views.find((v) => v.id === 'ready')?.count).toBe(2);
  });

  it('@AC-F05-1.1 logs one prdash:facts:readiness line per read of the list: counts by state and by cause, with the request id, and never a title, a PR key or a check name (T024)', async () => {
    const read = { mergeRules: { state: 'read' as const } };
    const failing = { name: 'secret-check-name', state: 'failure' as const, required: true, revisionId: sha('a') };
    await put(detail(90, read));
    await put(detail(91, read));
    await put(detail(92, { ...read, checks: [failing] }));
    await put(detail(93, { mergeRules: { state: 'partial', cause: 'no-access' } }));
    const destination = memoryDestination();
    const logs = createLoggerFactory({ destination, level: 'debug' });
    const queue = createCacheQueuePort({ ...portDeps(), readinessLog: logs.log('prdash:facts:readiness') });
    const records = await logs.withCorrelation('req-readiness-1', () => queue.list(who));
    const lines = destination.entries().filter((e) => e['ns'] === 'prdash:facts:readiness');
    expect(lines).toHaveLength(1);
    const data = lines[0]?.['data'] as { rows: number; ready: number; notReady: number; unknown: number; causes: Record<string, number> };
    expect(lines[0]).toMatchObject({ evt: 'readiness.read', reqId: 'req-readiness-1' });
    expect([data.rows, data.ready, data.notReady, data.unknown]).toEqual([4, 2, 1, 1]);
    // The count by state is the count of the rows' own states, and each unknown line's cause is counted once.
    for (const [state, key] of [['ready', 'ready'], ['not-ready', 'notReady'], ['unknown', 'unknown']] as const) {
      expect(data[key], state).toBe(records.filter((r) => r.readiness?.state === state).length);
    }
    const causes = records.flatMap((r) => r.readiness?.unknownBecause.map((u) => u.cause) ?? []);
    expect(causes.length).toBeGreaterThan(0);
    expect(Object.values(data.causes).reduce((n, c) => n + c, 0)).toBe(causes.length);
    for (const cause of new Set(causes)) expect(data.causes[cause]).toBe(causes.filter((c) => c === cause).length);
    // Counts only.
    const text = destination.text();
    expect(text).not.toContain('secret-check-name');
    expect(text).not.toContain(REPO);
    expect(text).not.toContain('A title');
    for (const r of records) expect(text).not.toContain(r.title);
    // A second read logs a second line, even when every row is kept.
    await queue.list(who);
    expect(destination.entries().filter((e) => e['ns'] === 'prdash:facts:readiness')).toHaveLength(2);
  });

  it('counts approvals from each reviewer\'s latest standing vote, and mergeability as the platform said it', async () => {
    const vote = (reviewerRef: string, value: 'approved' | 'changes-requested', votedAt: number, stale = false) => ({ reviewerRef, value, platformValue: value, votedAt, stale });
    await put(detail(9, { votes: [vote('U_a', 'approved', 1), vote('U_a', 'changes-requested', 2), vote('U_b', 'approved', 3), vote('U_c', 'approved', 4, true)], mergeable: 'conflicting', threads: [{ platformId: 't1', kind: 'review', resolved: false, outdated: false, comments: [] }, { platformId: 't2', kind: 'review', resolved: true, outdated: false, comments: [] }] }));
    await put(detail(10, { mergeable: 'unknown' }));
    expect(await row(9)).toMatchObject({ approvals: { have: 1, need: 'unknown' }, conflict: true, openThreads: 1 });
    expect((await row(10)).conflict).toBe('unknown');
  });

  it('has the views read the row\'s own tier at its repository\'s scope: a repo override changes the row and the fast path together (F04 T025, AC-F04-3.1)', async () => {
    const WEB = `${ORG}/web`;
    const docs = { path: 'docs/guide.md', status: 'modified' as const, additions: 3, deletions: 1, revisionId: sha('a') };
    const green = { mergeRules: { state: 'read' as const }, checks: [{ name: 'ci', state: 'success' as const, required: true, revisionId: sha('a') }], files: [docs] };
    await put(detail(70, green));
    await put(detail(71, { ...green, prKey: key(71, WEB), repo: 'acme/web' }));
    const builtin = loadBuiltinPack().criteria;
    // At acme/web the low-risk rule is turned off: a docs-only PR there has no rule that gives it a tier.
    const overridden = (scope: { key: string }): readonly Criterion[] => (scope.key === WEB ? builtin.map((c) => (c.id === 'risk.low' ? { ...c, enabled: false } : c)) : builtin);
    const queue = createQueue({ port: createCacheQueuePort({ ...portDeps(), engineFacts: queueEngineFacts(cache, { criteria: overridden }) }) });
    const all = await queue.select(who, { view: 'all', limit: '500' });
    expect(all.items.filter((i) => i.number >= 70).map((i) => [i.number, i.risk])).toEqual(expect.arrayContaining([[70, 'low'], [71, 'unknown']]));
    const fast = await queue.select(who, { view: 'fast', limit: '500' });
    expect(fast.items.map((i) => i.number)).toContain(70);
    expect(fast.items.map((i) => i.number)).not.toContain(71);
  });

  it('shows a bot account as a bot, which has no accountable human by design (F04 T014)', async () => {
    await put(detail(11, { author: BOT }));
    expect((await row(11)).author).toEqual({ kind: 'bot', name: 'build-bot[bot]' });
  });

  it('shows the author type as not known, never a person, while a detector cannot be judged (F04 T014, AC-F04-1.2)', async () => {
    await put(without(detail(63), 'commitTrailers'));
    expect((await row(63)).author).toEqual({ kind: 'unknown', name: 'Sam Rivera' });
  });

  it('shows an agent PR with the person accountable for it, from the provenance facts (F04 T014, AC-F04-2.1)', async () => {
    await put(detail(64, { commitTrailers: ['Co-Authored-By: Claude <noreply@anthropic.com>'] }));
    expect((await row(64)).author).toEqual({ kind: 'agent', agent: 'Claude', directedBy: 'Sam Rivera' });
  });

  it('names the directory person an agent PR\'s linked author stands for', async () => {
    const linked = queueEngineFacts(cache, {
      personOf: (_source, account) => Promise.resolve(account.platformUserId === 'U_sam' ? 'person-1' : undefined),
      personName: (id) => Promise.resolve(id === 'person-1' ? 'Samantha Rivera' : undefined),
    });
    await put(detail(65, { commitTrailers: ['Co-Authored-By: Claude <noreply@anthropic.com>'] }));
    expect((await createCacheQueuePort({ ...portDeps(), engineFacts: linked }).list(who)).find((r) => r.number === 65)?.author).toMatchObject({ kind: 'agent', directedBy: 'Samantha Rivera' });
    // A person the directory cannot name leaves the owner not known, not a guess.
    const unnamed = queueEngineFacts(cache, { personOf: () => Promise.resolve('person-9') });
    expect((await createCacheQueuePort({ ...portDeps(), engineFacts: unnamed }).list(who)).find((r) => r.number === 65)?.author).toMatchObject({ kind: 'agent', ownerUnknown: true });
  });

  it('shows an agent PR from a service account as owned by nobody, or the owner as not known when assignees are not (F04 T014)', async () => {
    const SERVICE = { platformUserId: 'U_svc', login: 'svc-account', kind: 'service' as const };
    const trailer = ['Co-Authored-By: Claude <noreply@anthropic.com>'];
    await put(detail(66, { author: SERVICE, commitTrailers: trailer, assignees: [] }));
    await put(without(detail(67, { author: SERVICE, commitTrailers: trailer }), 'assignees'));
    await put(detail(68, { author: SERVICE, commitTrailers: trailer, assignees: [OTHER] }));
    expect((await row(66)).author).toEqual({ kind: 'agent', agent: 'Claude' });
    expect((await row(67)).author).toEqual({ kind: 'agent', agent: 'Claude', ownerUnknown: true });
    expect((await row(68)).author).toEqual({ kind: 'agent', agent: 'Claude', directedBy: 'Sam Rivera' });
  });

  it('gives each row the address of the PR on its platform, from the one builder', async () => {
    await put(detail(13));
    expect((await row(13)).url).toBe('https://github.com/acme/api/pull/13');
  });

  it('uses the size budget in force for the PR\'s repo', async () => {
    budgets.set(REPO, 1500);
    await put(detail(12));
    expect((await row(12)).size.budget).toBe(1500);
  });

  it('leaves out a PR in an excluded repo, and a PR that is not open', async () => {
    await put(detail(13));
    await put(detail(14, { state: 'merged' }));
    excluded.add(REPO);
    expect((await rows()).map((r) => r.number)).toEqual([]);
    excluded.clear();
    expect((await rows()).map((r) => r.number)).toEqual([13]);
  });
});

describe('waiting on me, from the cache (T022)', () => {
  const view = async (id: 'mine' | 'team' | 'convo' | 'authored') => selectQueue(await rows(), { view: id }).items.map((i) => i.number);
  const request = { reviewerRef: 'U_me', kind: 'account' as const, login: 'me', required: false, requestedAt: T0 - HOUR };

  it('lists a PR that asks me, or a team I am in, and none that ask someone else', async () => {
    await put(detail(20, { reviewers: [request] }));
    await put(detail(21, { reviewers: [{ reviewerRef: 'T_core', kind: 'team', login: 'acme/core', required: false }] }));
    await put(detail(22, { reviewers: [{ reviewerRef: 'T_other', kind: 'team', login: 'acme/other', required: false }, { reviewerRef: 'U_sam', kind: 'account', login: 'sam', required: false }] }));
    expect((await view('mine')).sort()).toEqual([20, 21]);
    expect(await view('team')).toEqual([21]);
  });

  it('stops waiting once I responded after the last push, and waits again after a re-request or a push', async () => {
    const voted = { reviewerRef: 'U_me', value: 'commented' as const, platformValue: 'COMMENTED', votedAt: T0 - 10 * HOUR, stale: false };
    await put(detail(23, { reviewers: [{ ...request, requestedAt: T0 - 30 * HOUR }], votes: [voted] }));
    expect(await view('mine')).toEqual([]);
    await put(detail(23, { reviewers: [request], votes: [voted] })); // asked again after I answered
    expect(await view('mine')).toEqual([23]);
  });

  it('puts a PR where someone mentions me and I have not answered under Replies waiting on me, and my own under My PRs needing action', async () => {
    const comment = (id: string, login: string, body: string, createdAt: number) => ({ platformId: id, author: login === 'me' ? ME : OTHER, body, createdAt });
    await put(detail(24, { threads: [{ platformId: 't', kind: 'issue', resolved: false, outdated: false, comments: [comment('c1', 'sam', 'what do you think @me?', T0 - 2 * HOUR)] }] }));
    await put(detail(25, { author: ME, checks: [{ name: 'ci', state: 'failure', required: true, revisionId: sha('a') }] }));
    await put(detail(26, { threads: [{ platformId: 't', kind: 'issue', resolved: false, outdated: false, comments: [comment('c2', 'sam', 'ping @me', T0 - 2 * HOUR), comment('c3', 'me', 'done', T0 - HOUR)] }] }));
    expect(await view('convo')).toEqual([24]);
    expect(await view('authored')).toEqual([25]);
  });

  it('knows no one on a source it has no identity for, rather than guessing', async () => {
    await createSqliteSourceStore({ db }).put({ ...source, id: 'gh:ghe.contoso.test', baseUrl: 'https://ghe.contoso.test', displayName: 'ghe.contoso.test' });
    const idless = createCacheQueuePort({ ...portDeps(), identities: { read: () => Promise.resolve([]) } });
    await put(detail(27, { reviewers: [request] }));
    expect(selectQueue(await idless.list(who), { view: 'mine' }).items).toEqual([]);
  });
});

describe('a PR whose platform gives no line counts (#651)', () => {
  it('has an unknown size, with its file count, and a PR with counts on one file only is unknown too, never a partial sum', async () => {
    const file = (path: string, counts?: { additions: number; deletions: number }) => ({ path, status: 'modified' as const, revisionId: sha('a'), ...(counts ?? {}) });
    await put(detail(60, { files: [file('a.ts'), file('b.ts')] }));
    await put(detail(61, { files: [file('a.ts', { additions: 5, deletions: 1 }), file('b.ts')] }));
    await put(detail(62, { files: [file('a.ts', { additions: 5, deletions: 1 }), file('b.ts', { additions: 2, deletions: 0 })] }));
    expect((await row(60)).size).toMatchObject({ added: 'unknown', deleted: 'unknown', files: 2 });
    expect((await row(61)).size).toMatchObject({ added: 'unknown', deleted: 'unknown', files: 2 });
    expect((await row(62)).size).toMatchObject({ added: 7, deleted: 1, files: 2 });
    const item = await row(60);
    const { facts, files, searchText, ...clientItem } = item;
    void facts;
    void files;
    void searchText;
    expect(Value.Check(QueueItem, clientItem)).toBe(true);
  });
});

describe('what a PR works out to is kept between reads (T045, #611)', () => {
  it('reads a PR in full only when it, who I am, or its size budget changed, and the wait still moves with the clock', async () => {
    const visible = createVisiblePrs({ cache, excluded: () => Promise.resolve(false) });
    let gets = 0;
    let now = T0;
    const kept = createCacheQueuePort({ ...portDeps(), sizeBudgetFor: (_who, scopeKey) => Promise.resolve(budgets.get(scopeKey) ?? 400), prs: { list: (q) => visible.list(q), get: (k) => { gets += 1; return visible.get(k); } }, now: () => now });
    await put(detail(40, { reviewers: [{ reviewerRef: 'T_core', kind: 'team', login: 'acme/core', required: false, requestedAt: T0 - 2 * HOUR }] }));
    await put(detail(41));
    const first = await kept.list(who);
    expect(gets).toBe(2);
    await kept.list(who);
    expect(gets).toBe(2);
    // Two hours on: nothing is read again, yet the wait is two hours longer.
    now = T0 + 2 * HOUR;
    const later = await kept.list(who);
    expect(gets).toBe(2);
    expect(later.find((r) => r.number === 40)?.waitHours).toBe((first.find((r) => r.number === 40)?.waitHours ?? 0) + 2);
    // The PR is fetched again with changes: that one is read, the other is not.
    await cache.ingest({ detail: detail(41, { title: 'Renamed' }), sourceId: SRC, fetchedAt: T0 + 1 });
    expect((await kept.list(who)).find((r) => r.number === 41)?.title).toBe('Renamed');
    expect(gets).toBe(3);
    // A repo's size budget changes: its PRs are worked out again with it.
    budgets.set(REPO, 50);
    expect((await kept.list(who)).find((r) => r.number === 40)?.size.budget).toBe(50);
    expect(gets).toBe(5);
    // I leave the team: the PR that asked it is no longer a team request, with no PR changed.
    expect((await kept.list(who)).find((r) => r.number === 40)?.facts.requestedTeam).toBe(true);
    await createSqliteSourceIdentityStore({ db }).replaceGroups(SRC, []);
    expect((await kept.list(who)).find((r) => r.number === 40)?.facts.requestedTeam).toBe(false);
  });
});

describe('the kept answer follows exclusions and who I am (T045, #611)', () => {
  it('a PR in a repo that is excluded leaves the next read, and is back, current, when the repo is included again', async () => {
    const visible = createVisiblePrs({ cache, excluded: (scope) => Promise.resolve(excluded.has(scope.key)) });
    const port = createCacheQueuePort({ ...portDeps(), prs: visible });
    await put(detail(50));
    await put(detail(51));
    expect((await port.list(who)).map((r) => r.number).sort()).toEqual([50, 51]);
    excluded.add(REPO);
    expect(await port.list(who)).toEqual([]);
    // While it was left out the PR changed on the platform and was fetched (the repo was excluded: the cache keeps the rows, a later fetch lands).
    await cache.ingest({ detail: detail(50, { title: 'Changed while excluded' }), sourceId: SRC, fetchedAt: T0 + 10 });
    excluded.clear();
    expect((await port.list(who)).find((r) => r.number === 50)?.title).toBe('Changed while excluded');
  });

  it('a different account on the source is a different "me": the PRs are worked out again for it', async () => {
    const identities = createSqliteSourceIdentityStore({ db });
    const port = createCacheQueuePort(portDeps());
    await put(detail(52, { reviewers: [{ reviewerRef: 'U_me', kind: 'account', login: 'me', required: false, requestedAt: T0 - HOUR }] }));
    expect((await port.list(who))[0]?.facts.requestedMe).toBe(true);
    await identities.put({ ...identity, platformUserId: 'U_someone_else', login: 'someone-else', observedAt: T0 + 1 });
    expect((await port.list(who))[0]?.facts.requestedMe).toBe(false);
  });
});

describe('scored and ranked with the weights in force (T021, AC-F02-2.4)', () => {
  it('skips what is unknown, and says so in a row that adds no points', async () => {
    await put(detail(30, { mergeRules: { state: 'read' }, mergeable: 'unknown', reviewers: [{ reviewerRef: 'U_me', kind: 'account', login: 'me', required: false, requestedAt: T0 - 60 * HOUR }], checks: [{ name: 'ci', state: 'success', required: true, revisionId: sha('a') }] }));
    const queue = createQueue({ port: port(), settings: () => Promise.resolve({ weights: DEFAULT_WEIGHTS, defaultP75Hours: 24, sizeBudget: 400, showDrafts: false }) });
    const { items, views } = await queue.select(who, { view: 'mine' });
    const [item] = items;
    expect(item?.factors.map((f) => f.label)).toEqual(expect.arrayContaining(['Past p75 wait (60h vs the default 24h)', 'Checks green', 'Not scored, unknown: replies waiting on you, commits since you reviewed']));
    expect(item?.factors.find((f) => f.label.startsWith('Not scored'))?.points).toBe(0);
    expect(item?.factors.reduce((n, f) => n + f.points, 0)).toBe(item?.score);
    // A source change is medium risk by the criteria, so it is judged and left off the fast path; the views that need a fact that is unknown leave the PR out and say how many and why.
    const fast = views.find((v) => v.id === 'fast');
    expect([fast?.count, fast?.hint]).toEqual([0, expect.not.stringContaining('not judged')]);
    expect(views.find((v) => v.id === 'ready')?.hint).toContain('what the platform requires of them');
    expect(views.find((v) => v.id === 'unowned')?.count).toBe(0);
  });

  it('does not count an agent PR as unowned until it knows who directs the agent, and counts one nobody directs', async () => {
    const SERVICE = { platformUserId: 'U_svc', login: 'svc-account', kind: 'service' as const };
    const trailer = ['Co-Authored-By: Claude <noreply@anthropic.com>'];
    await put(without(detail(31, { author: SERVICE, commitTrailers: trailer }), 'assignees'));
    const unknownOwner = await createQueue({ port: port() }).select(who, {});
    expect(unknownOwner.views.find((v) => v.id === 'unowned')).toMatchObject({ count: 0, hint: expect.stringContaining('who directs an agent is not known yet') });
    expect(unknownOwner.views.find((v) => v.id === 'agent')?.count).toBe(1);
    await put(detail(31, { author: SERVICE, commitTrailers: trailer, assignees: [] }));
    const nobody = await createQueue({ port: port() }).select(who, {});
    expect(nobody.views.find((v) => v.id === 'unowned')?.count).toBe(1);
  });
});

function portDeps() {
  return {
    prs: createVisiblePrs({ cache, excluded: () => Promise.resolve(false) }),
    engineFacts: queueEngineFacts(cache),
    sources: createSqliteSourceStore({ db }),
    identities: createIdentityReader({ stores: { sources: createSqliteSourceStore({ db }), identities: createSqliteSourceIdentityStore({ db }) } }),
    sizeBudgetFor: () => Promise.resolve(400),
    defaultP75Hours: () => Promise.resolve(24),
    workingWindow: () => Promise.resolve(ALWAYS),
    now: () => T0,
  };
}

describe('file kinds and the fast path from the cache (F17 T045, AC-F17-1.1)', () => {
  const file = (path: string, over: Record<string, unknown> = {}) => ({ path, status: 'modified' as const, additions: 5, deletions: 1, revisionId: sha('a'), ...over });
  // The fast path needs green required checks, and which checks are required is known only once the rules for the branch were read (F05).
  const readDetail = (n: number, over: Partial<PullRequestDetail> = {}): PullRequestDetail => detail(n, { mergeRules: { state: 'read' }, ...over });
  const green = [{ name: 'ci', state: 'success' as const, required: true, revisionId: sha('a') }];
  const fastOf = async (): Promise<{ numbers: number[]; hint: string | undefined }> => {
    const page = await createQueue({ port: port() }).select(who, { view: 'fast', limit: '500' });
    return { numbers: page.items.map((i) => i.number).sort((a, b) => a - b), hint: page.views.find((v) => v.id === 'fast')?.hint };
  };

  it('carries what each changed file is, from its path, on the record and never to a client', async () => {
    await put(readDetail(70, { files: [file('docs/guide.md'), file('src/a.ts'), file('package-lock.json'), file('.github/workflows/ci.yml')] }));
    const r = await row(70);
    expect(r.files).toEqual([
      { path: 'docs/guide.md', kind: 'docs', status: 'modified' }, { path: 'src/a.ts', kind: 'source', status: 'modified' },
      { path: 'package-lock.json', kind: 'lockfile', status: 'modified' }, { path: '.github/workflows/ci.yml', kind: 'ci-config', status: 'modified' },
    ]);
    const page = await createQueue({ port: port() }).select(who, { view: 'all' });
    expect(JSON.stringify(page.items)).not.toContain('"kind":"docs"');
  });

  it('puts a docs or tests PR with green checks and no conflict on the fast path, and leaves off the rest, from the cache alone', async () => {
    await put(readDetail(71, { files: [file('docs/guide.md'), file('tests/a.test.ts')], checks: green }));
    await put(readDetail(72, { files: [file('src/a.ts')], checks: green }));
    await put(readDetail(73, { files: [file('docs/guide.md')], checks: green, mergeable: 'conflicting' }));
    await put(readDetail(74, { files: [file('docs/guide.md')] }));
    await put(readDetail(75, { files: [file('docs/guide.md', { additions: 400, deletions: 0 })], checks: green }));
    await put(readDetail(76, { files: [file('docs/auth/guide.md')], checks: green }));
    await put(readDetail(77, { files: [file('package.json'), file('package-lock.json')], checks: green }));
    await put(readDetail(78, { files: [file('docs/guide.md')], checks: green, draft: true }));
    const { numbers } = await fastOf();
    // 72 is source (medium), 73 conflicts, 74 has no checks, 75 is over the line cap, 76 is under a path the high tier names? (auth), 77 edits a manifest, 78 is a draft.
    expect(numbers).toEqual([71]);
  });

  it('a PR that edits a manifest is left off the fast path with no blob read: a manifest is not a docs, test or lockfile kind, so it is judged and not "not judged"', async () => {
    await put(readDetail(80, { files: [file('docs/guide.md'), file('package.json')], checks: green }));
    const { numbers, hint } = await fastOf();
    expect(numbers).toEqual([]);
    expect(hint).not.toContain('not judged');
  });

  it('a PR whose platform gives no line counts is not judged on the fast path (an Azure DevOps PR)', async () => {
    await put(readDetail(81, { files: [{ path: 'docs/guide.md', status: 'modified' as const, revisionId: sha('a') }], checks: green }));
    const { numbers, hint } = await fastOf();
    expect(numbers).toEqual([]);
    expect(hint).toContain('1 open PR is not judged');
  });
});

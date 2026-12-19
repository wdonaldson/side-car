/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { tokenCookieName } from '@prdash/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createCriteria, loadBuiltinPack, registerCriteriaSettings } from '../src/sections/criteria/index.js';
import { createSettings, createSettingsRegistry, createMemoryScopeTree, GLOBAL } from '../src/sections/settings/index.js';
import { createSqliteSettingsStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';
import { createCriteriaMatcher, createFixtureQueuePort, createViewSetFactory, criteriaByRepo, repoKeyOf, type QueueRecord } from '../src/sections/ranking/index.js';

// F17 T022 (AC-F17-1.2): a scope overrides a criterion's `enabled` and `params`; the PRs of that scope (and only those) are judged by the
// result, the panel's list says which scopes override what, and explain can be asked at a repository's scope.

// An injected request has no socket, so the service names the cookie for the port in its Host header: say which port, and name the cookie from it.
const PORT = 8123;
const HOST = `127.0.0.1:${PORT}`;
const COOKIE = `${tokenCookieName(PORT)}=launch-token-0123456789`;
const principal: Principal = { id: 'owner-1' as Ulid, kind: 'local' };
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const SOURCE: ScopeRef = { level: 'source', key: 'gh:github.com' };
const LABS: ScopeRef = { level: 'org', key: 'gh:github.com/contoso-labs' };
const ACME: ScopeRef = { level: 'org', key: 'gh:github.com/acme' };
const SEARCH: ScopeRef = { level: 'repo', key: 'gh:github.com/contoso-labs/search-service' };
const DOCS: ScopeRef = { level: 'repo', key: 'gh:github.com/acme/docs-site' };
const FAST = 'fastpath.default';

let db: Db;
let app: FastifyInstance;
let criteria: ReturnType<typeof createCriteria>;
const port = createFixtureQueuePort(NOW);

async function boot(): Promise<void> {
  db = openMemoryStorage();
  let n = 0;
  let t = 1_000;
  const ulid = (): Ulid => `ULID${String(++n).padStart(20, '0')}` as Ulid;
  const now = (): number => (t += 5);
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now, ulid, localDay: () => '2026-12-17' });
  const tree = createMemoryScopeTree();
  tree.add(SOURCE, GLOBAL);
  tree.add(LABS, SOURCE);
  tree.add(ACME, SOURCE);
  tree.add(SEARCH, LABS);
  tree.add(DOCS, ACME);
  const keys = createSettingsRegistry();
  const builtin = loadBuiltinPack();
  registerCriteriaSettings(keys, builtin);
  const settings = createSettings({ registry: keys, store: createSqliteSettingsStore(db), tree, clock: { now, localDay: () => '2026-12-17' }, ids: { ulid } });
  criteria = createCriteria({ unitOfWork: registry.unitOfWork(), resolver: settings.resolver, ids: { ulid }, clock: { now }, principal, builtin });
  const matcher = createCriteriaMatcher({
    engine: criteria.engine, now: () => NOW, port,
    inForce: async (who, scope) => (await criteria.service.list(scope, who)).map((r) => r.criterion), showDrafts: async () => false,
  });
  app = await buildApp({ token: 'launch-token-0123456789', webRoot: '/nonexistent-web-root', criteria: { ...criteria.handlers, matcher } });
}

beforeEach(boot);
afterEach(async () => {
  await app.close();
  db.close();
});

const q = (scope: ScopeRef): string => (scope.level === 'global' ? '' : `&level=${scope.level}&key=${encodeURIComponent(scope.key)}`);
const get = async (url: string): Promise<any> => (await app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { cookie: COOKIE, host: HOST } })).json();
const post = async (url: string, payload: unknown): Promise<any> => (await app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { cookie: COOKIE, host: HOST }, payload: payload as never })).json();
const detail = async (id: string, scope: ScopeRef = GLOBAL): Promise<any> => get(`/criteria/item?id=${id}${q(scope)}`);

/** The built-in fast path, with its line cap a parameter (so a scope can override it), saved at Global. From pack 2.1.0 the pack declares `maxLines` itself; before, this declares it. */
async function declareCap(): Promise<void> {
  const base = (await detail(FAST)).item.criterion;
  const when = { ...base.when, all: base.when.all.map((c: any) => (c.fact === 'size.linesChanged' ? { ...c, value: { param: 'maxLines' } } : c)) };
  const saved = await post('/criteria/save', { criterion: { ...base, when, params: { ...(base.params ?? {}), maxLines: { type: 'integer', default: 300, min: 1, max: 5000 } } }, scope: GLOBAL, fromVersion: 0 });
  expect(saved.ok, JSON.stringify(saved)).toBe(true);
}
const overrideAt = async (scope: ScopeRef, cap: number): Promise<any> => {
  const found = await detail(FAST, scope);
  const base = found.item.criterion;
  return post('/criteria/save', { criterion: { ...base, params: { ...base.params, maxLines: { ...base.params.maxLines, default: cap } } }, scope, fromVersion: found.latestVersion });
};

async function fastByRepo(): Promise<Map<string, number>> {
  const records = [...(await port.list(principal))] as QueueRecord[];
  const global = (await criteria.service.list(GLOBAL, principal)).map((r) => r.criterion);
  const byRepo = await criteriaByRepo(criteria.service, principal, records.map((r) => r.prKey));
  const set = createViewSetFactory({ engine: criteria.engine, now: () => NOW })(principal, global, byRepo);
  const out = new Map<string, number>();
  for (const r of records) {
    const repo = repoKeyOf(r.prKey) as string;
    if (set.verdicts(r).get('fast') === true) out.set(repo, (out.get(repo) ?? 0) + 1);
  }
  return out;
}

describe('which scopes override a criterion, and how many', () => {
  it('@AC-F17-1.2 the list says which scopes override each criterion and how many criteria each scope stores', async () => {
    await declareCap();
    expect((await overrideAt(SEARCH, 50)).ok).toBe(true);
    expect((await overrideAt(DOCS, 80)).ok).toBe(true);
    const atGlobal = await get('/criteria');
    expect(atGlobal.overrideCount).toBe(0);
    expect(atGlobal.overrideScopes).toHaveLength(2);
    expect(atGlobal.overrideScopes).toEqual(expect.arrayContaining([{ ...SEARCH, count: 1 }, { ...DOCS, count: 1 }]));
    const fast = atGlobal.criteria.find((c: any) => c.criterion.id === FAST);
    expect(fast.overriddenAt).toHaveLength(2);
    expect(fast.overriddenAt).toEqual(expect.arrayContaining([SEARCH, DOCS]));
    expect(atGlobal.criteria.find((c: any) => c.criterion.id === 'view.waiting-on-me').overriddenAt).toEqual([]);
    const atRepo = await get(`/criteria?${q(SEARCH).slice(1)}`);
    expect(atRepo.overrideCount).toBe(1);
    expect((await detail(FAST)).item.overriddenAt).toHaveLength(2);
  });

  it('@AC-F17-1.2 a reset takes the scope out of the list and the count', async () => {
    await declareCap();
    await overrideAt(SEARCH, 50);
    const reset = await post('/criteria/reset', { criterionId: FAST, scope: SEARCH });
    expect(reset.ok).toBe(true);
    const after = await get('/criteria');
    expect(after.overrideScopes).toEqual([]);
    expect(after.criteria.find((c: any) => c.criterion.id === FAST).overriddenAt).toEqual([]);
  });

  it('@AC-F17-1.2 a scope may change only whether a criterion is on and its parameters: a changed condition is refused', async () => {
    await declareCap();
    const base = (await detail(FAST, SEARCH)).item.criterion;
    const refused = await post('/criteria/save', { criterion: { ...base, when: { fact: 'isDraft', op: 'eq', value: false } }, scope: SEARCH, fromVersion: 0 });
    expect(refused).toMatchObject({ ok: false, reason: 'invalid' });
    expect((await get('/criteria')).overrideScopes).toEqual([]);
  });
});

describe('the PRs of an overriding scope', () => {
  it('@AC-F17-1.2 a repository override moves that repository\'s PRs and nobody else\'s', async () => {
    await declareCap();
    const before = await fastByRepo();
    expect(before.get(SEARCH.key)).toBe(6);
    await overrideAt(SEARCH, 50);
    const after = await fastByRepo();
    expect(after.get(SEARCH.key)).toBe(4); // the 190 and the 96 line PRs left
    for (const [repo, n] of before) if (repo !== SEARCH.key) expect(after.get(repo)).toBe(n);
  });

  it('@AC-F17-1.2 an org override covers every repository below it, and a repository\'s own override is nearer', async () => {
    await declareCap();
    await overrideAt(LABS, 50);
    expect((await fastByRepo()).get(SEARCH.key)).toBe(4);
    await overrideAt(SEARCH, 1000);
    expect((await fastByRepo()).get(SEARCH.key)).toBe(6);
  });

  it('@AC-F17-1.2 turning the fast path off at a repository takes that repository off it, and only that one', async () => {
    const before = await fastByRepo();
    const base = (await detail(FAST, DOCS)).item.criterion;
    expect((await post('/criteria/save', { criterion: { ...base, enabled: false }, scope: DOCS, fromVersion: 0 })).ok).toBe(true);
    const after = await fastByRepo();
    expect(after.get(DOCS.key)).toBeUndefined();
    for (const [repo, n] of before) if (repo !== DOCS.key) expect(after.get(repo)).toBe(n);
  });

  it('@AC-F17-1.2 with no override anywhere, nothing is read again and every PR is judged by Global\'s criteria', async () => {
    expect(await criteriaByRepo(criteria.service, principal, [`${SEARCH.key}#1`])).toEqual(new Map());
  });

  it('@AC-F17-1.2 a reset puts the repository back', async () => {
    await declareCap();
    const before = await fastByRepo();
    await overrideAt(SEARCH, 50);
    await post('/criteria/reset', { criterionId: FAST, scope: SEARCH });
    expect(await fastByRepo()).toEqual(before);
  });
});

describe('explain and preview at a scope', () => {
  it('@AC-F17-1.2 explain reads the repository\'s override: the same PR is eligible at Global and not at the repository', async () => {
    await declareCap();
    await overrideAt(SEARCH, 50);
    const records = [...(await port.list(principal))] as QueueRecord[];
    const hit = records.find((r) => repoKeyOf(r.prKey) === SEARCH.key && r.size.added !== 'unknown' && r.size.deleted !== 'unknown' && (r.size.added as number) + (r.size.deleted as number) === 96);
    expect(hit).toBeDefined();
    const prKey = encodeURIComponent((hit as QueueRecord).prKey);
    const global = await get(`/criteria/explain?id=${FAST}&prKey=${prKey}`);
    const here = await get(`/criteria/explain?id=${FAST}&prKey=${prKey}${q(SEARCH)}`);
    expect(global.result).toBe('true');
    expect(here.result).toBe('false');
    expect(here.scope).toEqual(SEARCH);
    expect(here.trace.map((l: any) => l.text).join(' ')).toMatch(/50/);
  });

  it('@AC-F17-1.2 the preview at a scope judges only the PRs that scope covers', async () => {
    const draft = { ...(await detail('view.low-risk-fast-path')).item.criterion, id: 'view.custom.fast-mine', label: 'Fast mine' };
    const all = await post('/criteria/preview', { criterion: draft });
    const here = await post('/criteria/preview', { criterion: draft, scope: SEARCH });
    const records = [...(await port.list(principal))] as QueueRecord[];
    expect(all.considered).toBeGreaterThan(here.considered);
    expect(here.considered).toBe(records.filter((r) => repoKeyOf(r.prKey) === SEARCH.key && r.draft !== true).length);
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Principal, Ulid } from '@prdash/contracts';
import { LIVE_KEY_CRITERIA } from '@prdash/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createCriteria, loadBuiltinPack, registerCriteriaSettings } from '../src/sections/criteria/index.js';
import { createSettings, createSettingsRegistry, createMemoryScopeTree, GLOBAL } from '../src/sections/settings/index.js';
import { createSqliteSettingsStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';
import { serviceCompose } from '../src/service-handlers.js';

// F17 T011 (AC-F17-1.1, AC-F17-4.1) over the wire: the criteria routes list, save, copy, disable, delete, reset and restore a
// criterion, answer a refusal with the issues and the floor that refused it, and return no credential.

const COOKIE = 'prdash_token_80=launch-token-0123456789';
const principal: Principal = { id: 'owner-1' as Ulid, kind: 'local' };
const repo = { level: 'repo', key: 'gh:github.com/acme/api' };

let db: Db;
let app: FastifyInstance;

async function boot(): Promise<void> {
  db = openMemoryStorage();
  let n = 0;
  let t = 1_800_000_000_000;
  const ulid = (): Ulid => `ULID${String(++n).padStart(20, '0')}` as Ulid;
  const now = (): number => (t += 5);
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now, ulid, localDay: () => '2026-12-17' });
  const tree = createMemoryScopeTree();
  tree.add({ level: 'source', key: 'gh:github.com' }, GLOBAL);
  tree.add({ level: 'org', key: 'gh:github.com/acme' }, { level: 'source', key: 'gh:github.com' });
  tree.add(repo as never, { level: 'org', key: 'gh:github.com/acme' });
  const keys = createSettingsRegistry();
  const builtin = loadBuiltinPack();
  registerCriteriaSettings(keys, builtin);
  const settings = createSettings({ registry: keys, store: createSqliteSettingsStore(db), tree, clock: { now, localDay: () => '2026-12-17' }, ids: { ulid } });
  const criteria = createCriteria({ unitOfWork: registry.unitOfWork(), resolver: settings.resolver, ids: { ulid }, clock: { now }, principal, builtin });
  app = await buildApp({ token: 'launch-token-0123456789', webRoot: '/nonexistent-web-root', criteria: criteria.handlers });
}

beforeEach(boot);
afterEach(async () => {
  await app.close();
  db.close();
});

const get = async (url: string): Promise<{ status: number; body: any }> => {
  const res = await app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { cookie: COOKIE } });
  return { status: res.statusCode, body: res.json() };
};
const post = async (url: string, payload: unknown): Promise<{ status: number; body: any }> => {
  const res = await app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { cookie: COOKIE }, payload: payload as never });
  return { status: res.statusCode, body: res.json() };
};
const mine = (label: string, over: Record<string, unknown> = {}): any => ({
  schemaVersion: '1.0.0', id: `view.custom.${label}`, kind: 'view', version: 1, label, group: 'Custom', enabled: true,
  when: { fact: 'size.linesChanged', op: 'lte', value: 50 }, then: { section: 'my-queue' }, ...over,
});

describe('reading', () => {
  it('lists the built-in criteria for Global, with where each came from and whether it is locked @AC-F17-1.1', async () => {
    const r = await get('/criteria');
    expect(r.status).toBe(200);
    expect(r.body.scope).toEqual({ level: 'global', key: 'global' });
    expect(r.body.criteria).toHaveLength(49);
    expect(r.body.criteria.every((c: any) => c.from === 'default' && c.issues.length === 0 && typeof c.locked === 'boolean')).toBe(true);
  });

  it('lists exactly the four platform views as locked, and refuses to turn one off or change it @AC-F17-1.1', async () => {
    const list = (await get('/criteria')).body.criteria;
    expect(list.filter((c: any) => c.locked).map((c: any) => c.criterion.id)).toEqual(['view.github', 'view.azure-devops', 'view.agent-authored', 'view.all-open']);
    const r = await post('/criteria/disable', { criterionId: 'view.github', scope: GLOBAL, fromVersion: 0 });
    expect(r.body).toMatchObject({ ok: false, reason: 'locked' });
    expect((await get('/criteria/views')).body.views.map((v: any) => v.id)).toContain('view.github');
  });

  it('says a criterion matches nothing when it has not matched for 30 days, and only then @AC-F17-1.1', async () => {
    const day = 86_400_000;
    const at = 1_800_000_000_000;
    const seen = db.prepare('INSERT INTO criterion_seen (owner_id, scope_key, criterion_id, first_evaluated_at, last_matched_at, version) VALUES (?, ?, ?, ?, ?, 1)');
    seen.run(principal.id, 'global', 'view.past-p75-wait', at - 90 * day, at - 31 * day);
    seen.run(principal.id, 'global', 'view.github', at - 90 * day, at - 2 * day);
    seen.run(principal.id, 'global', 'view.all-open', at - 90 * day, null);
    const list: any[] = (await get('/criteria')).body.criteria;
    const since = (id: string): unknown => list.find((c) => c.criterion.id === id)?.matchesNothingSince;
    expect(since('view.past-p75-wait')).toBe(at - 31 * day);
    expect(since('view.all-open')).toBe(at - 90 * day);
    expect(since('view.github')).toBeUndefined();
    expect(since('view.mine')).toBeUndefined();
  });

  it('reads one criterion with each layer, and says 404 for one that is not there', async () => {
    await post('/criteria/disable', { criterionId: 'view.past-p75-wait', scope: repo, fromVersion: 0 });
    const r = await get('/criteria/item?id=view.past-p75-wait&level=repo&key=gh:github.com/acme/api');
    expect(r.status).toBe(200);
    expect(r.body.item.criterion.enabled).toBe(false);
    expect(r.body.layers.map((l: any) => l.from)).toEqual([repo, 'default']);
    expect(r.body.latestVersion).toBe(1);
    expect((await get('/criteria/item?id=view.nope')).status).toBe(404);
  });

  it('refuses a scope it cannot read, as a bad request', async () => {
    expect((await get('/criteria?level=galaxy&key=x')).status).toBe(400);
    expect((await get('/criteria?level=repo')).status).toBe(400);
  });
});

describe('writing', () => {
  it('saves a custom view, which then lists with its version, and counts versions up @AC-F17-1.1', async () => {
    const a = await post('/criteria/save', { criterion: mine('tiny'), scope: GLOBAL, fromVersion: 0 });
    expect(a.body).toMatchObject({ ok: true, version: 1, criterion: { id: 'view.custom.tiny', version: 1 } });
    const b = await post('/criteria/save', { criterion: mine('tiny', { label: 'Tiny PRs' }), scope: GLOBAL, fromVersion: 1 });
    expect(b.body).toMatchObject({ ok: true, version: 2 });
    const list = (await get('/criteria')).body.criteria.find((c: any) => c.criterion.id === 'view.custom.tiny');
    expect(list).toMatchObject({ criterion: { label: 'Tiny PRs', version: 2 }, from: GLOBAL });
    expect((await get('/criteria/versions?id=view.custom.tiny')).body.versions.map((v: any) => v.version)).toEqual([2, 1]);
  });

  it('answers a refusal with the issues, each naming its floor @AC-F17-4.1', async () => {
    const ai = await post('/criteria/save', { criterion: { ...mine('x'), id: 'fastpath.custom.x', kind: 'fast-path', then: undefined, when: { fact: 'ai.state', op: 'eq', value: 'none' } }, scope: GLOBAL, fromVersion: 0 });
    expect(ai.status).toBe(200);
    expect(ai.body).toMatchObject({ ok: false, reason: 'invalid' });
    expect(ai.body.issues.map((i: any) => i.floor)).toContain('ai-quarantine');
    const write = await post('/criteria/save', { criterion: mine('y', { then: { section: 'my-queue', approve: true } }), scope: GLOBAL, fromVersion: 0 });
    expect(write.body.issues.map((i: any) => i.floor)).toContain('no-write');
    expect((await get('/criteria')).body.criteria).toHaveLength(49);
  });

  it('refuses a stale save with the latest version, and a request with the wrong shape as a bad request', async () => {
    await post('/criteria/save', { criterion: mine('tiny'), scope: GLOBAL, fromVersion: 0 });
    expect((await post('/criteria/save', { criterion: mine('tiny'), scope: GLOBAL, fromVersion: 0 })).body).toEqual({ ok: false, reason: 'stale', latest: 1 });
    expect((await post('/criteria/save', { criterion: mine('tiny'), scope: GLOBAL })).status).toBe(400);
    expect((await post('/criteria/save', { criterion: mine('tiny'), scope: GLOBAL, fromVersion: 0, extra: 1 })).status).toBe(400);
  });

  it('copies, disables, restores, deletes and resets, and keeps the history of a deleted criterion @AC-F17-1.3', async () => {
    const copy = await post('/criteria/copy', { criterionId: 'view.past-p75-wait', scope: GLOBAL, label: 'Slow, mine' });
    expect(copy.body).toMatchObject({ ok: true, criterion: { id: 'view.custom.slow-mine', version: 1 } });
    const id = 'view.custom.slow-mine';
    await post('/criteria/save', { criterion: { ...copy.body.criterion, label: 'Slow v2' }, scope: GLOBAL, fromVersion: 1 });
    const restored = await post('/criteria/restore', { criterionId: id, scope: GLOBAL, toVersion: 1, fromVersion: 2 });
    expect(restored.body).toMatchObject({ ok: true, version: 3, criterion: { label: 'Slow, mine' } });
    expect((await post('/criteria/disable', { criterionId: id, scope: GLOBAL, fromVersion: 3 })).body).toMatchObject({ ok: true, version: 4 });
    expect((await post('/criteria/delete', { criterionId: id, scope: GLOBAL })).body).toEqual({ ok: true });
    expect((await get('/criteria')).body.criteria.find((c: any) => c.criterion.id === id)).toBeUndefined();
    expect((await get(`/criteria/versions?id=${id}`)).body.versions.map((v: any) => v.action)).toEqual(['delete', 'disable', 'restore', 'save', 'save']);
    expect((await post('/criteria/delete', { criterionId: 'view.past-p75-wait', scope: GLOBAL })).body).toMatchObject({ ok: false, reason: 'not-allowed' });
    await post('/criteria/disable', { criterionId: 'view.past-p75-wait', scope: repo, fromVersion: 0 });
    expect((await post('/criteria/reset', { criterionId: 'view.past-p75-wait', scope: repo })).body).toEqual({ ok: true });
    expect((await get('/criteria?level=repo&key=gh:github.com/acme/api')).body.criteria.find((c: any) => c.criterion.id === 'view.past-p75-wait').from).toBe('default');
  });

  it('announces each change on the live channel: one criteria.changed event, which the service maps to the criteria key', async () => {
    await post('/criteria/save', { criterion: mine('tiny'), scope: GLOBAL, fromVersion: 0 });
    const rows = db.prepare("SELECT kind FROM change_event WHERE kind = 'criteria.changed'").all();
    expect(rows).toHaveLength(1);
    const wiring = serviceCompose({ settingKeys: createSettingsRegistry(), now: Date.now });
    expect(typeof wiring).toBe('function');
    expect(LIVE_KEY_CRITERIA).toBe('criteria');
  });
});

describe('the catalogue, the floors and the views', () => {
  it('lists the facts with what each is, and which are not available yet, and the twelve operators', async () => {
    const r = (await get('/criteria/facts')).body;
    expect(r.facts.length).toBe(75);
    expect(r.operators.map((o: any) => o.op)).toHaveLength(12);
    const f = r.facts.find((x: any) => x.id === 'size.linesChanged');
    expect(f).toMatchObject({ label: 'Changed lines', type: 'int', origin: 'platform', section: 'sync' }); // the owner, which the editor's picker shows
    expect(typeof f.available).toBe('boolean');
    expect(r.facts.find((x: any) => x.id === 'risk.tier').available).toBe(true); // defined by a criterion, not a provider
  });

  it('lists the floors, locked, with their words', async () => {
    const r = (await get('/criteria/floors')).body;
    expect(r.floors.map((f: any) => f.id)).toContain('bulk-prefilter');
    expect(r.floors.every((f: any) => f.text.length > 20)).toBe(true);
  });

  it('lists the enabled views in order, and drops one that is turned off', async () => {
    const before = (await get('/criteria/views')).body.views;
    expect(before.length).toBe(23); // the 14 views of the queue and the nine `view.focus.*` of Focus (F03 T006)
    // The four platform views are locked (pack 2.0.0), so one that can be turned off is chosen.
    await post('/criteria/disable', { criterionId: 'view.past-p75-wait', scope: GLOBAL, fromVersion: 0 });
    const after = (await get('/criteria/views')).body.views;
    expect(after.map((v: any) => v.id)).toEqual(before.filter((v: any) => v.id !== 'view.past-p75-wait').map((v: any) => v.id));
  });
});

describe('what the routes never return', () => {
  it('holds no credential, locator or token-shaped text in any reply', async () => {
    await post('/criteria/save', { criterion: mine('tiny'), scope: GLOBAL, fromVersion: 0 });
    const replies = await Promise.all(['/criteria', '/criteria/facts', '/criteria/floors', '/criteria/views', '/criteria/item?id=view.custom.tiny', '/criteria/versions?id=view.custom.tiny'].map((u) => get(u)));
    const text = JSON.stringify(replies.map((r) => r.body));
    expect(text).not.toMatch(/ghp_|github_pat_|Bearer |-----BEGIN|mock-token|mock-ado-pat|https?:\/\//);
  });

  it('needs the launch token', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/criteria' });
    expect(res.statusCode).toBeGreaterThanOrEqual(401);
    const post = await app.inject({ method: 'POST', url: '/api/v1/criteria/save', payload: {} });
    expect(post.statusCode).toBeGreaterThanOrEqual(401);
  });
});

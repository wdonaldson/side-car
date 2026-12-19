/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Principal, Ulid } from '@prdash/contracts';
import { tokenCookieName } from '@prdash/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createCriteria, loadBuiltinPack, registerCriteriaSettings } from '../src/sections/criteria/index.js';
import { createSettings, createSettingsRegistry, createMemoryScopeTree, GLOBAL } from '../src/sections/settings/index.js';
import { createSqliteSettingsStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';

// F17 T023 (AC-F17-1.1, AC-F17-1.3): a change made through the routes the editor uses is in the Activity log and announces itself on
// the change-event log (which is what makes the queue follow with no restart). There is no Activity route yet, so the rows are read.

const PORT = 8123;
const HOST = `127.0.0.1:${PORT}`;
const COOKIE = `${tokenCookieName(PORT)}=launch-token-0123456789`;
const principal: Principal = { id: 'owner-1' as Ulid, kind: 'local' };
let db: Db;
let app: FastifyInstance;

beforeEach(async () => {
  db = openMemoryStorage();
  let n = 0;
  let t = 1_000;
  const ulid = (): Ulid => `ULID${String(++n).padStart(20, '0')}` as Ulid;
  const now = (): number => (t += 5);
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now, ulid, localDay: () => '2026-12-17' });
  const keys = createSettingsRegistry();
  const builtin = loadBuiltinPack();
  registerCriteriaSettings(keys, builtin);
  const settings = createSettings({ registry: keys, store: createSqliteSettingsStore(db), tree: createMemoryScopeTree(), clock: { now, localDay: () => '2026-12-17' }, ids: { ulid } });
  const criteria = createCriteria({ unitOfWork: registry.unitOfWork(), resolver: settings.resolver, ids: { ulid }, clock: { now }, principal, builtin });
  app = await buildApp({ token: 'launch-token-0123456789', webRoot: '/nonexistent-web-root', criteria: criteria.handlers });
});
afterEach(async () => {
  await app.close();
  db.close();
});

const get = async (url: string): Promise<any> => (await app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { cookie: COOKIE, host: HOST } })).json();
const post = async (url: string, payload: unknown): Promise<any> => (await app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { cookie: COOKIE, host: HOST }, payload: payload as never })).json();
const activity = () => db.prepare("SELECT summary, data FROM activity_entry WHERE kind = 'criteria' ORDER BY at, id").all() as { summary: string; data: string }[];
const events = () => db.prepare("SELECT event_key FROM change_event WHERE kind = 'criteria.changed' ORDER BY seq").all() as { event_key: string }[];

describe('what an edit leaves behind', () => {
  it('@AC-F17-1.1 a save is one Activity entry and one change event, naming the criterion and its versions', async () => {
    const item = (await get('/criteria/item?id=fastpath.default')).item.criterion;
    const when = { ...item.when, all: item.when.all.map((c: any) => (c.fact === 'size.linesChanged' ? { ...c, value: 33 } : c)) };
    const saved = await post('/criteria/save', { criterion: { ...item, when }, scope: GLOBAL, fromVersion: 0 });
    expect(saved.ok).toBe(true);
    const rows = activity();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.summary).toMatch(/^Saved fastpath\.default at Global \(version 0 to 1\)/);
    expect(JSON.parse(rows[0]?.data ?? '{}')).toMatchObject({ kind: 'criteria', criterionId: 'fastpath.default', fromVersion: 0, toVersion: 1 });
    expect(events()).toHaveLength(1);
  });

  it('@AC-F17-1.3 a restore is its own Activity entry, and the restored version is the newest', async () => {
    const item = (await get('/criteria/item?id=fastpath.default')).item.criterion;
    const edit = (cap: number) => ({ ...item, when: { ...item.when, all: item.when.all.map((c: any) => (c.fact === 'size.linesChanged' ? { ...c, value: cap } : c)) } });
    await post('/criteria/save', { criterion: edit(33), scope: GLOBAL, fromVersion: 0 });
    await post('/criteria/save', { criterion: edit(40), scope: GLOBAL, fromVersion: 1 });
    const restored = await post('/criteria/restore', { criterionId: 'fastpath.default', scope: GLOBAL, toVersion: 1, fromVersion: 2 });
    expect(restored).toMatchObject({ ok: true, version: 3 });
    expect(activity().map((r) => r.summary.split(' at ')[0])).toEqual(['Saved fastpath.default', 'Saved fastpath.default', 'Restored fastpath.default']);
    const versions = (await get('/criteria/versions?id=fastpath.default')).versions.map((v: any) => [v.version, v.action, v.restoredFrom]);
    expect(versions).toEqual([[3, 'restore', 1], [2, 'save', null], [1, 'save', null]]);
    expect((await get('/criteria/item?id=fastpath.default')).item.criterion.when.all.find((c: any) => c.fact === 'size.linesChanged').value).toBe(33);
  });

  it('@AC-F17-1.1 a refused save leaves nothing: no Activity entry, no event', async () => {
    const item = (await get('/criteria/item?id=fastpath.default')).item.criterion;
    const refused = await post('/criteria/save', { criterion: { ...item, when: { fact: 'ai.highestSeverity', op: 'eq', value: 'low' } }, scope: GLOBAL, fromVersion: 0 });
    expect(refused.ok).toBe(false);
    expect(activity()).toHaveLength(0);
    expect(events()).toHaveLength(0);
  });
});

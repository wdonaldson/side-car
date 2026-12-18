/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Principal, Ulid } from '@prdash/contracts';
import { tokenCookieName } from '@prdash/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createCriteria, loadBuiltinPack, registerCriteriaSettings } from '../src/sections/criteria/index.js';
import { createSettings, createSettingsRegistry, createMemoryScopeTree, GLOBAL } from '../src/sections/settings/index.js';
import { createSqliteSettingsStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';
import { createCriteriaMatcher, createFixtureQueuePort } from '../src/sections/ranking/index.js';

// F17 T024 (AC-F17-2.1, AC-F17-2.2) over the wire: a draft is previewed over the queue's PRs and one PR is explained, without writing
// anything; a draft that does not validate answers with its issues and the floor; an unknown fact is unknown in the trace.

// An injected request has no socket, so the service names the cookie for the port in its Host header: say which port, and name the cookie from it.
const PORT = 8123;
const HOST = `127.0.0.1:${PORT}`;
const COOKIE = `${tokenCookieName(PORT)}=launch-token-0123456789`;
const principal: Principal = { id: 'owner-1' as Ulid, kind: 'local' };
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);

let db: Db;
let app: FastifyInstance;
let withMatcher = true;

async function boot(): Promise<void> {
  db = openMemoryStorage();
  let n = 0;
  let t = 1_000;
  const ulid = (): Ulid => `ULID${String(++n).padStart(20, '0')}` as Ulid;
  const now = (): number => (t += 5);
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now, ulid, localDay: () => '2026-12-17' });
  const tree = createMemoryScopeTree();
  tree.add({ level: 'source', key: 'gh:github.com' }, GLOBAL);
  tree.add({ level: 'org', key: 'gh:github.com/acme' }, { level: 'source', key: 'gh:github.com' });
  const keys = createSettingsRegistry();
  const builtin = loadBuiltinPack();
  registerCriteriaSettings(keys, builtin);
  const settings = createSettings({ registry: keys, store: createSqliteSettingsStore(db), tree, clock: { now, localDay: () => '2026-12-17' }, ids: { ulid } });
  const criteria = createCriteria({ unitOfWork: registry.unitOfWork(), resolver: settings.resolver, ids: { ulid }, clock: { now }, principal, builtin });
  const matcher = createCriteriaMatcher({
    engine: criteria.engine, now: () => NOW, port: createFixtureQueuePort(NOW),
    inForce: async (who) => (await criteria.service.list(GLOBAL, who)).map((r) => r.criterion), showDrafts: async () => false,
  });
  app = await buildApp({ token: 'launch-token-0123456789', webRoot: '/nonexistent-web-root', criteria: withMatcher ? { ...criteria.handlers, matcher } : criteria.handlers });
}

beforeEach(async () => {
  withMatcher = true;
  await boot();
});
afterEach(async () => {
  await app.close();
  db.close();
});

const get = async (url: string): Promise<{ status: number; body: any }> => {
  const res = await app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { cookie: COOKIE, host: HOST } });
  return { status: res.statusCode, body: res.json() };
};
const post = async (url: string, payload: unknown): Promise<{ status: number; body: any }> => {
  const res = await app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { cookie: COOKIE, host: HOST }, payload: payload as never });
  return { status: res.statusCode, body: res.json() };
};
const mine = (label: string, over: Record<string, unknown> = {}): any => ({
  schemaVersion: '1.0.0', id: `view.custom.${label}`, kind: 'view', version: 1, label, group: 'Custom', enabled: true,
  when: { fact: 'size.linesChanged', op: 'lte', value: 50 }, then: { section: 'my-queue' }, ...over,
});
const stored = async (id: string): Promise<any> => (await get(`/criteria/item?id=${id}`)).body.item.criterion;

describe('what the queue supplies', () => {
  it('@AC-F17-2.1 the facts route calls a fact the queue supplies available, and one nothing fills not available yet', async () => {
    const facts = (await get('/criteria/facts')).body.facts as { id: string; available: boolean }[];
    expect(facts.find((f) => f.id === 'size.linesChanged')?.available).toBe(true);
    expect(facts.find((f) => f.id === 'ai.highestSeverity')?.available).toBe(false);
  });

  it('@AC-F17-2.1 where no queue is composed the facts route is as it was: nothing the queue supplies is claimed', async () => {
    await app.close();
    db.close();
    withMatcher = false;
    await boot();
    const facts = (await get('/criteria/facts')).body.facts as { id: string; available: boolean }[];
    expect(facts.find((f) => f.id === 'size.linesChanged')?.available).toBe(false);
  });
});

describe('POST /criteria/preview', () => {
  it('@AC-F17-2.2 judges a draft over the queue\'s PRs and lists who would join and leave, each with its trace', async () => {
    const before = await stored('view.waiting-on-me');
    const draft = { ...before, when: { fact: 'size.linesChanged', op: 'lte', value: 100000 } };
    const { status, body } = await post('/criteria/preview', { criterion: draft });
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.considered).toBeGreaterThan(0);
    expect(body.joined).toBeGreaterThan(0);
    expect(body.joins.length).toBeLessThanOrEqual(50);
    for (const j of body.joins) {
      expect(j).toMatchObject({ now: 'true' });
      expect(j.before).not.toBe('true');
      expect(j.trace[0]).toMatchObject({ depth: 0, result: 'true' });
      expect(typeof j.title).toBe('string');
    }
    // Those the criterion in force matched and the draft does not leave, and say what they are now.
    for (const l of body.leaves) expect(l.before).toBe('true');
  });

  it('@AC-F17-2.2 writes nothing: the criterion, its versions and the Activity log are as they were', async () => {
    const before = await get('/criteria/versions?id=view.waiting-on-me');
    const draft = { ...(await stored('view.waiting-on-me')), label: 'Renamed in the preview', when: { fact: 'isDraft', op: 'eq', value: true } };
    await post('/criteria/preview', { criterion: draft });
    expect((await get('/criteria/versions?id=view.waiting-on-me')).body).toEqual(before.body);
    expect((await stored('view.waiting-on-me')).label).not.toBe('Renamed in the preview');
    // and a view in the queue still counts what it did: the preview did not leave its draft in the compile cache
    const same = await post('/criteria/preview', { criterion: await stored('view.waiting-on-me') });
    expect(same.body.joined).toBe(0);
    expect(same.body.left).toBe(0);
  });

  it('@AC-F17-2.2 a new criterion has nothing before it: every match is a join', async () => {
    const { body } = await post('/criteria/preview', { criterion: mine('new') });
    expect(body.ok).toBe(true);
    expect(body.was).toBe(0);
    expect(body.joined).toBe(body.matching);
    for (const j of body.joins) expect(j.before).toBe('none');
  });

  it('@AC-F17-4.1 a draft that does not validate answers with the issues and the floor, and judges nothing', async () => {
    const bad = mine('fast', { id: 'fastpath.custom.x', kind: 'fast-path', then: undefined, when: { fact: 'ai.highestSeverity', op: 'eq', value: 'low' } });
    const { status, body } = await post('/criteria/preview', { criterion: bad });
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: false, reason: 'invalid' });
    expect(body.issues.map((i: any) => i.floor)).toContain('ai-quarantine');
  });

  it('@AC-F17-2.2 a fact nothing fills is unknown in the trace and counted as unknown, never as false', async () => {
    const draft = mine('ai', { when: { fact: 'ai.highestSeverity', op: 'eq', value: 'high' } });
    const { body } = await post('/criteria/preview', { criterion: draft });
    expect(body.matching).toBe(0);
    expect(body.unknown).toBe(body.considered);
    const orig = await stored('view.waiting-on-me');
    const dropped = await post('/criteria/preview', { criterion: { ...orig, when: { fact: 'ai.highestSeverity', op: 'eq', value: 'high' } } });
    expect(dropped.body.left).toBe(dropped.body.was);
    for (const l of dropped.body.leaves) {
      expect(l.now).toBe('unknown');
      expect(l.trace.every((t: any) => t.result === 'unknown')).toBe(true);
    }
  });

  it('is refused without the launch token, and is not available where no matcher is composed', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/criteria/preview', payload: { criterion: mine('x') } as never });
    expect(res.statusCode).toBe(401);
    await app.close();
    db.close();
    withMatcher = false;
    await boot();
    expect((await post('/criteria/preview', { criterion: mine('x') })).status).toBe(404);
  });
});

describe('GET /criteria/explain', () => {
  const firstPr = async (): Promise<string> => (await createFixtureQueuePort(NOW).list(principal)).find((r) => r.draft !== true)?.prKey ?? '';

  it('@AC-F17-2.1 says each condition of the criterion in force with the PR\'s value and a verdict, with its version and scope', async () => {
    const prKey = await firstPr();
    const { status, body } = await get(`/criteria/explain?id=view.waiting-on-me&prKey=${encodeURIComponent(prKey)}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ criterionId: 'view.waiting-on-me', scope: { level: 'global', key: 'global' }, prKey });
    expect(body.version).toBeGreaterThanOrEqual(1);
    expect(['true', 'false', 'unknown']).toContain(body.result);
    expect(body.trace[0].result).toBe(body.result);
    expect(body.trace[0].text).toMatch(/\S/);
  });

  it('@AC-F17-2.1 shows a floor as its own line on a guarded kind', async () => {
    const prKey = await firstPr();
    const { body } = await get(`/criteria/explain?id=fastpath.default&prKey=${encodeURIComponent(prKey)}`);
    expect(body.trace.some((t: any) => t.floor !== undefined)).toBe(true);
  });

  it('answers 404 for a PR that is not the reader\'s and for a criterion that is not there', async () => {
    expect((await get('/criteria/explain?id=view.waiting-on-me&prKey=gh%3Agithub.com%2Fnobody%2Fnone%231')).status).toBe(404);
    expect((await get(`/criteria/explain?id=view.nope&prKey=${encodeURIComponent(await firstPr())}`)).status).toBe(404);
  });
});

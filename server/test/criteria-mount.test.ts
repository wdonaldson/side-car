import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLoggerFactory } from '@prdash/core';
import { LIVE_KEY_CRITERIA, LIVE_PATH, LOOPBACK_HOST, tokenCookieName, TOKEN_PARAM, createApiClient, type LiveMessage } from '@prdash/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { startService, type ServiceHandle } from '../src/sections/service/process.js';
import { MIGRATIONS, openStorage } from '../src/sections/storage/index.js';
import { serviceCompose } from '../src/service-handlers.js';

// F17 T039 (AC-F17-1.1): the criteria routes are mounted in the running service, not only in the dev server. On a migrated data
// folder the real service lists the built-in criteria, saves a change as the next version, reads the versions back, refuses a rule
// that breaks a floor naming the floor, and tells an open browser to read again over the live channel. No route returns a credential.

const LAUNCH = 'launch-token-0123456789';
const NOW = Date.parse('2026-03-07T15:00:00Z');
const dirs: string[] = [];
const handles: ServiceHandle[] = [];
afterEach(async () => {
  while (handles.length > 0) await handles.pop()?.stop();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

async function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-crit-mount-'));
  dirs.push(dir);
  (await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => NOW })).db.close();
  const { settingKeys } = await createRegistrations({});
  const written: string[] = [];
  const logs = createLoggerFactory({ destination: { write: (l: string) => void written.push(l) }, level: 'debug' });
  const handle = await startService({ dataDir: dir, token: LAUNCH, port: 0, webRoot: '/nonexistent-web-root', now: () => NOW, appVersion: '0.0.1', logs, compose: serviceCompose({ settingKeys, env: { PATH: process.env['PATH'] ?? '' }, home: dir, now: () => NOW }) });
  handles.push(handle);
  const base = new URL(handle.url).origin;
  const api = createApiClient({ fetch: ((path: string, init?: RequestInit) => fetch(`${base}${path}`, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), cookie: `${tokenCookieName(Number(new URL(base).port))}=${LAUNCH}` } })) as typeof fetch });
  return { base, api, written };
}

const GLOBAL = { level: 'global', key: 'global' } as const;
const mine = (label: string) => ({ schemaVersion: '1.0.0', id: 'view.custom.tiny', kind: 'view', version: 1, label, group: 'Custom', enabled: true, when: { fact: 'size.linesChanged', op: 'lte', value: 50 }, then: { section: 'my-queue' } });

describe('the criteria routes in the real service', () => {
  it('lists the built-in criteria, saves the next version and reads the versions back @AC-F17-1.1', async () => {
    const r = await rig();
    const list = await r.api.criteria();
    expect(list.scope).toEqual(GLOBAL);
    expect(list.criteria.length).toBeGreaterThan(30);
    expect(list.criteria.every((c) => c.from === 'default' && c.issues.length === 0)).toBe(true);
    expect(await r.api.saveCriterion({ criterion: mine('Tiny') as never, scope: GLOBAL, fromVersion: 0 })).toMatchObject({ ok: true, version: 1 });
    expect(await r.api.saveCriterion({ criterion: mine('Tiny PRs') as never, scope: GLOBAL, fromVersion: 1 })).toMatchObject({ ok: true, version: 2 });
    expect((await r.api.criterionVersions({ id: 'view.custom.tiny' })).versions.map((v) => v.version)).toEqual([2, 1]);
    expect((await r.api.criteria()).criteria.find((c) => c.criterion.id === 'view.custom.tiny')?.criterion.label).toBe('Tiny PRs');
    expect((await r.api.criteriaFloors()).floors.length).toBeGreaterThan(0);
  });

  it('previews a draft and explains a PR in the real service: over an empty queue, a preview of nothing and a PR that is not there @AC-F17-2.2', async () => {
    const r = await rig();
    expect(await r.api.criteriaPreview({ criterion: mine('Tiny') as never })).toMatchObject({ ok: true, considered: 0, matching: 0, joins: [], leaves: [] });
    await expect(r.api.criteriaExplain({ id: 'view.waiting-on-me', prKey: 'gh:github.com/acme/api#1' })).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a rule that lets AI findings into the fast path, naming the floor @AC-F17-4.1', async () => {
    const r = await rig();
    const bad = { ...mine('x'), id: 'fastpath.custom.x', kind: 'fast-path', then: undefined, when: { fact: 'ai.state', op: 'eq', value: 'none' } };
    const refused = await r.api.saveCriterion({ criterion: bad as never, scope: GLOBAL, fromVersion: 0 });
    expect(refused).toMatchObject({ ok: false, reason: 'invalid' });
    expect(JSON.stringify(refused)).toContain('ai-quarantine');
  });

  it('tells an open browser to read the criteria again over the live channel, and holds no credential @AC-F17-1.1', async () => {
    const r = await rig();
    const socket = new WebSocket(`ws://${LOOPBACK_HOST}:${new URL(r.base).port}${LIVE_PATH}?${TOKEN_PARAM}=${LAUNCH}`);
    const messages: LiveMessage[] = [];
    socket.addEventListener('message', (e) => messages.push(JSON.parse(String(e.data)) as LiveMessage));
    await expect.poll(() => messages.some((m) => m.type === 'hello')).toBe(true);
    await r.api.saveCriterion({ criterion: mine('Tiny') as never, scope: GLOBAL, fromVersion: 0 });
    await expect.poll(() => messages.some((m) => m.type === 'invalidate' && m.keys.includes(LIVE_KEY_CRITERIA)), { timeout: 3000 }).toBe(true);
    socket.close();
    const everything = [JSON.stringify(await r.api.criteria()), ...r.written].join('\n');
    expect(everything).not.toMatch(/token|secret|password/i);
  });

  it('refuses the routes without the launch token', async () => {
    const r = await rig();
    expect((await fetch(`${r.base}/api/v1/criteria`)).status).toBe(401);
    expect((await fetch(`${r.base}/api/v1/criteria/save`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(401);
  });
});

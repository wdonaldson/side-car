import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLoggerFactory } from '@prdash/core';
import { HistoryResponse, QueueResponse, FocusResponse, tokenCookieName, routes } from '@prdash/shared';
import { Value } from '@sinclair/typebox/value';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { NOT_SAMPLED, SAMPLE_ROUTES } from '../src/sections/sample/index.js';
import { startService } from '../src/sections/service/process.js';
import { MIGRATIONS, openStorage } from '../src/sections/storage/index.js';
import { serviceCompose } from '../src/service-handlers.js';

// F18 story 8 (AC-F18-8.10, 8.11, 8.12): the real service serves made-up PRs under /sample from an in-memory world, and touches nothing
// real: the data folder is byte-identical, nothing is created beside it, no connector exists to call a platform, every write and every
// route that is not a sampled read answers 409, and a connected source ends sample data. The real routes are unaffected.

const LAUNCH = 'launch-token-0123456789';
const dirs: string[] = [];
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const snapshot = (dir: string): string => {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [`${join(d, e.name)}:${e.name.endsWith('.lock') || e.name.endsWith('.json') && d.includes('/run') ? 'volatile' : createHash('sha256').update(readFileSync(join(d, e.name))).digest('hex')}`]));
  return walk(dir).sort().join('\n');
};

async function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-sample-'));
  dirs.push(dir);
  const NOW = Date.parse('2026-12-17T12:00:00Z');
  (await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => NOW })).db.close();
  const written: string[] = [];
  const logs = createLoggerFactory({ destination: { write: (line: string) => void written.push(line) }, level: 'debug' });
  const { settingKeys } = await createRegistrations({});
  const service = await startService({
    dataDir: dir, token: LAUNCH, port: 0, webRoot: '/nonexistent-web-root', now: () => NOW, appVersion: '0.0.1', logs,
    compose: serviceCompose({ settingKeys, connectors: { list: () => [] }, env: { PATH: process.env['PATH'] ?? '' }, home: dir, now: () => NOW }),
  });
  closers.push(() => service.stop());
  const base = new URL(service.url).origin;
  const call = async (method: string, path: string, body?: unknown, cookie = `${tokenCookieName(Number(new URL(base).port))}=${LAUNCH}`) => {
    const res = await fetch(`${base}${path}`, { method, headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    return { status: res.status, body: (res.headers.get('content-type') ?? '').includes('json') ? (JSON.parse(text) as unknown) : text };
  };
  return { dir, call, written, now: NOW };
}

describe('every GET route has a decision about sample data @AC-F18-8.11', () => {
  it('is sampled (and a GET) or says why not, never both and never neither', () => {
    const sampled = new Set(SAMPLE_ROUTES.map((r) => `${r.method} ${r.path}`));
    for (const r of SAMPLE_ROUTES) expect(r.method, `${r.path} is sampled but is not a read`).toBe('GET');
    for (const [name, def] of Object.entries(routes)) {
      if (def.method !== 'GET') continue;
      const isSampled = sampled.has(`GET ${def.path}`);
      const reason = NOT_SAMPLED[name];
      expect(isSampled || reason !== undefined, `GET route "${name}" needs a decision: add it to SAMPLE_ROUTES or NOT_SAMPLED (server/src/sections/sample/api/register.ts)`).toBe(true);
      expect(isSampled && reason !== undefined, `GET route "${name}" is both sampled and in NOT_SAMPLED`).toBe(false);
    }
    for (const name of Object.keys(NOT_SAMPLED)) expect(Object.keys(routes), `NOT_SAMPLED names "${name}", which is not a route`).toContain(name);
  });
});

describe('sample data on the real service', () => {
  it('serves made-up PRs from both platforms, in Focus, the queue and History, under /sample @AC-F18-8.10', async () => {
    const r = await rig();
    const q = await r.call('GET', '/sample/api/v1/queue?view=all&limit=500');
    expect(q.status, JSON.stringify(q.body)).toBe(200);
    expect(Value.Check(QueueResponse, q.body)).toBe(true);
    const queue = q.body as { items: { prKey: string; url: string; waitHours: number }[]; all: number };
    expect(queue.all).toBeGreaterThan(3);
    expect(new Set(queue.items.map((i) => i.prKey.split(':')[0]))).toEqual(new Set(['gh', 'ado']));
    // Links are made-up hosts, never a loopback address, and nothing of the mocks' ports is left.
    for (const i of queue.items) expect(i.url, i.prKey).toMatch(/^https:\/\/[a-z.]+\.sample\.invalid\//);
    expect(queue.items.some((i) => i.waitHours > 0)).toBe(true);
    const f = await r.call('GET', '/sample/api/v1/focus');
    expect(f.status).toBe(200);
    expect(Value.Check(FocusResponse, f.body)).toBe(true);
    const h = await r.call('GET', '/sample/api/v1/history');
    expect(h.status).toBe(200);
    expect(Value.Check(HistoryResponse, h.body)).toBe(true);
    expect((h.body as { entries: unknown[] }).entries.length).toBeGreaterThan(0);
    // The real routes are untouched: with no source, the real queue is empty.
    expect(((await r.call('GET', '/api/v1/queue?view=all')).body as { all: number }).all).toBe(0);
  });

  it('opens on a queue that has something waiting on the user, from each platform, because an empty first screen is a poor first look @AC-F18-8.10', async () => {
    const r = await rig();
    const q = (await r.call('GET', '/sample/api/v1/queue?view=mine')).body as { items: { prKey: string }[]; total: number };
    expect(q.total).toBeGreaterThanOrEqual(2);
    expect(new Set(q.items.map((i) => i.prKey.split(':')[0]))).toEqual(new Set(['gh', 'ado']));
  });

  it('answers every write, and every route that is not a sampled read, with 409 and changes nothing @AC-F18-8.11', async () => {
    const r = await rig();
    for (const [method, path, body] of [
      ['POST', '/sample/api/v1/queue/settings', { showDrafts: true }],
      ['POST', '/sample/api/v1/focus/snooze', { prKey: 'x', until: 'tomorrow' }],
      ['POST', '/sample/api/v1/focus/hide', {}],
      ['POST', '/sample/api/v1/sources', { platform: 'github', edition: 'ghes', url: 'http://127.0.0.1:1' }],
      ['GET', '/sample/api/v1/sources', undefined],
      ['GET', '/sample/api/v1/credentials', undefined],
      ['GET', '/sample/api/v1/sync/status', undefined],
      ['PUT', '/sample/anything', {}],
    ] as const) {
      const res = await r.call(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(409);
      expect(res.body, `${method} ${path}`).toMatchObject({ error: 'sample-data' });
    }
    // Drafts are still off in the sample's own settings: the refused write did not reach it.
    expect(((await r.call('GET', '/sample/api/v1/queue/settings')).body as { showDrafts: boolean }).showDrafts).toBe(false);
    expect(((await r.call('GET', '/api/v1/queue/settings')).body as { showDrafts: boolean }).showDrafts).toBe(false);
  });

  it('leaves the data folder byte-identical, creates nothing beside it, and logs counts only @AC-F18-8.11', async () => {
    const r = await rig();
    const before = snapshot(r.dir);
    const tmpBefore = readdirSync(tmpdir()).filter((n) => n.startsWith('prdash-sample-')).sort();
    for (const p of ['/queue?view=all&limit=500', '/focus', '/focus/count', '/history', '/queue/settings']) expect((await r.call('GET', `/sample/api/v1${p}`)).status, p).toBe(200);
    await r.call('POST', '/sample/api/v1/queue/settings', { showDrafts: true });
    expect(snapshot(r.dir)).toBe(before);
    expect(readdirSync(tmpdir()).filter((n) => n.startsWith('prdash-sample-')).sort()).toEqual(tmpBefore);
    expect(existsSync(join(tmpdir(), `prdash-sample-${process.pid}`))).toBe(false);
    const lines = r.written.filter((l) => l.includes('prdash:sample'));
    expect(lines.length).toBeGreaterThan(0);
    const queue = (await r.call('GET', '/sample/api/v1/queue?view=all&limit=500')).body as { items: { title: string }[] };
    for (const l of lines) for (const i of queue.items) expect(l).not.toContain(i.title);
  });

  it('needs the launch token like every other route @AC-F18-8.11', async () => {
    const r = await rig();
    expect((await r.call('GET', '/sample/api/v1/queue', undefined, '')).status).toBe(401);
  });

  it('ends when a source is connected: the next read says so, and the real data is never in it @AC-F18-8.12', async () => {
    const r = await rig();
    expect((await r.call('GET', '/sample/api/v1/queue?view=all')).status).toBe(200);
    const { db } = await openStorage({ dataDir: r.dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => r.now, migrate: false });
    try {
      db.prepare("INSERT INTO source (id, owner_id, platform, base_url, edition, display_name, added_at, access) VALUES ('gh:real.example', ?, 'github', 'https://real.example', 'github.com', 'Real', ?, 'ok')")
        .run((db.prepare("SELECT value FROM meta WHERE key = 'principal_id'").get() as { value: string }).value, r.now);
    } finally {
      db.close();
    }
    for (const path of ['/sample/api/v1/queue?view=all', '/sample/api/v1/focus', '/sample/anything']) {
      const res = await r.call('GET', path);
      expect(res.status, path).toBe(409);
      expect(res.body, path).toMatchObject({ error: 'sample-ended' });
    }
  });
});

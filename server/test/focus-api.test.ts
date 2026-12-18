import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLoggerFactory } from '@prdash/core';
import { FocusCountResponse, FocusResponse, tokenCookieName } from '@prdash/shared';
import { Value } from '@sinclair/typebox/value';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { startService } from '../src/sections/service/process.js';
import { MIGRATIONS, openStorage } from '../src/sections/storage/index.js';
import { serviceCompose } from '../src/service-handlers.js';

// F03 T009 (AC-F03-1.1, 1.9): the real service answers GET /focus and GET /focus/count from the database, on one number, with nothing
// in either until a source and a criterion exist. No fixture adapter and no fixture fact provider are registered in the installed
// composition: the dev and e2e server alone has them. Nothing from a PR reaches the log.

const LAUNCH = 'launch-token-0123456789';
const NOW = Date.parse('2026-12-16T12:00:00Z');
const dirs: string[] = [];
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

async function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-focus-api-'));
  dirs.push(dir);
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
  const get = async (path: string, cookie = `${tokenCookieName(Number(new URL(base).port))}=${LAUNCH}`) => {
    const res = await fetch(`${base}/api/v1${path}`, { headers: { cookie } });
    const text = await res.text();
    return { status: res.status, body: (res.headers.get('content-type') ?? '').includes('json') ? (JSON.parse(text) as unknown) : text };
  };
  return { get, written };
}

describe('GET /focus and GET /focus/count on the real service', () => {
  it('answer an empty, valid list and a count of 0 from an empty database', async () => {
    const r = await rig();
    const list = await r.get('/focus');
    expect(list.status).toBe(200);
    expect(Value.Check(FocusResponse, list.body)).toBe(true);
    expect(list.body).toMatchObject({ critical: [], other: [], count: 0, hiddenDrafts: 0, warn: false, slots: { used: 0, cap: 5 }, followUps: [], asOf: NOW });
    const count = await r.get('/focus/count');
    expect(Value.Check(FocusCountResponse, count.body)).toBe(true);
    expect(count.body).toEqual({ count: 0 });
  });

  it('take a reason filter in the query and refuse one that is not a reason', async () => {
    const r = await rig();
    expect(((await r.get('/focus?ff=owner')).body as { ff?: string }).ff).toBe('owner');
    expect((await r.get('/focus?ff=nonsense')).status).toBe(400);
  });

  it('need the launch token like every other route', async () => {
    const r = await rig();
    expect((await r.get('/focus', '')).status).toBe(401);
  });

  it('log the read by counts under prdash:focus:read and name nothing of a PR', async () => {
    const r = await rig();
    await r.get('/focus');
    const lines = r.written.filter((l) => l.includes('prdash:focus:read'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('focus.read');
    expect(lines[0]).toContain('"critical":0');
  });
});

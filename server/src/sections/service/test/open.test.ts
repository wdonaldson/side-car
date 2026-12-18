import { tokenCookieName } from '@prdash/shared';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLoggerFactory, memoryDestination } from '@prdash/core';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS, openStorage } from '../../storage/index.js';
import { serviceInfoPath, tokenPath } from '../data-dir.js';
import { addressWithoutToken, createFakeOpener, openApp, openerCommand } from '../open.js';
import type { ProcessOps } from '../processes.js';
import { startService } from '../process.js';
import { readToken } from '../launch-code.js';

// `prdash open` (ADR-0020, threat LS-I2): the browser gets a one-time launch code made from the token file. No real
// browser is ever started here: the opener is a fake, and the service is the real one on a loopback port.

const T0 = Date.parse('2026-03-02T10:00:00Z');
const dirs: string[] = [];
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (stops.length > 0) await (stops.pop() as () => Promise<void>)();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-open-'));
  dirs.push(d);
  return d;
};
const alive = (...pids: number[]): ProcessOps => ({ alive: (p) => pids.includes(p), startedAt: () => undefined, killGroup: () => undefined });
const logs = () => createLoggerFactory({ destination: memoryDestination() });

async function running(clock: { now: number } = { now: T0 }): Promise<{ dir: string; token: string; clock: { now: number } }> {
  const dir = tmp();
  const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => clock.now });
  db.close();
  const service = await startService({ dataDir: dir, port: 0, webRoot: join(dir, 'no-web'), now: () => clock.now, logs: logs() });
  stops.push(() => service.stop());
  return { dir, token: readToken(dir) as string, clock };
}

describe('the service and its token file', () => {
  it('writes a token of its own to run/token at each start, and none of it reaches service.json @TM-LOOP-LAUNCH', async () => {
    const first = await running();
    const info = readFileSync(serviceInfoPath(first.dir), 'utf8');
    expect(info).not.toContain(first.token);
    expect(JSON.parse(info)).not.toHaveProperty('token');
    expect((JSON.parse(info) as { url: string }).url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    const second = await running();
    expect(second.token).not.toBe(first.token);
    expect(second.token.length).toBeGreaterThanOrEqual(30);
  });

  it('rotates the token when the service starts again on the same folder', async () => {
    const dir = tmp();
    const a = await startService({ dataDir: dir, port: 0, webRoot: join(dir, 'x'), now: () => T0, logs: logs() });
    const before = readToken(dir);
    await a.stop();
    expect(readToken(dir)).toBeUndefined();
    const b = await startService({ dataDir: dir, port: 0, webRoot: join(dir, 'x'), now: () => T0, logs: logs() });
    stops.push(() => b.stop());
    expect(readToken(dir)).not.toBe(before);
  });
});

describe('prdash open', () => {
  it('hands the browser a launch URL that works once, and never the token @TM-LOOP-LAUNCH', async () => {
    const r = await running();
    const opener = createFakeOpener();
    const result = await openApp({ dataDir: r.dir, now: () => r.clock.now, opener, processes: alive(process.pid) });
    expect(result).toEqual({ kind: 'opened' });
    expect(opener.opened).toHaveLength(1);
    const url = opener.opened[0] as string;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?launch=[^&]+$/);
    expect(url).not.toContain(r.token);
    expect(url).not.toContain('token=');

    const first = await fetch(url, { redirect: 'manual' });
    expect(first.status).toBe(302);
    expect(first.headers.get('location')).toBe('/');
    expect(first.headers.get('set-cookie')).toContain(`${tokenCookieName(Number(new URL(url).port))}=`); // named for the port the browser reached (AC-F18-8.15)
    expect((await fetch(url, { redirect: 'manual' })).status).toBe(401);
  });

  it('with --print gives the launch URL instead of opening anything, and it is just as single-use', async () => {
    const r = await running();
    const opener = createFakeOpener();
    const result = await openApp({ dataDir: r.dir, now: () => r.clock.now, opener, processes: alive(process.pid), print: true });
    expect(opener.opened).toEqual([]);
    expect(result.kind).toBe('printed');
    const url = (result as { url: string }).url;
    expect(url).not.toContain(r.token);
    expect((await fetch(url, { redirect: 'manual' })).status).toBe(302);
    expect((await fetch(url, { redirect: 'manual' })).status).toBe(401);
  });

  it('gives the URL when the browser cannot be started, so the person is not stuck', async () => {
    const r = await running();
    const opener = createFakeOpener({ fail: 'no browser found' });
    const result = await openApp({ dataDir: r.dir, now: () => r.clock.now, opener, processes: alive(process.pid) });
    expect(result).toMatchObject({ kind: 'failed', error: 'no browser found' });
    expect((result as { url: string }).url).toMatch(/\?launch=/);
  });

  it('says so when the service is not running, and does not read or print a token it should not use', async () => {
    const dir = tmp();
    const opener = createFakeOpener();
    expect(await openApp({ dataDir: dir, now: () => T0, opener })).toEqual({ kind: 'not-running' });
    // A service.json left by a crash, whose process is gone.
    mkdirSync(join(dir, 'run'), { recursive: true });
    writeFileSync(serviceInfoPath(dir), JSON.stringify({ pid: 999_999, port: 4317, url: 'http://127.0.0.1:4317/', startedAt: T0 }));
    writeFileSync(tokenPath(dir), 'stale-token-0123456789');
    expect(await openApp({ dataDir: dir, now: () => T0, opener, processes: alive() })).toEqual({ kind: 'not-running' });
    expect(opener.opened).toEqual([]);
  });

  it('says so when the service is running but its token file is gone', async () => {
    const r = await running();
    rmSync(tokenPath(r.dir));
    const opener = createFakeOpener();
    expect(await openApp({ dataDir: r.dir, now: () => r.clock.now, opener, processes: alive(process.pid) })).toEqual({ kind: 'no-token' });
    expect(opener.opened).toEqual([]);
  });
});

describe('starting a browser', () => {
  it('uses the system opener for each system, and $BROWSER first when the person has set one', () => {
    expect(openerCommand('darwin', {}, 'http://x/')).toEqual({ file: 'open', args: ['http://x/'] });
    expect(openerCommand('linux', {}, 'http://x/')).toEqual({ file: 'xdg-open', args: ['http://x/'] });
    expect(openerCommand('win32', {}, 'http://x/')).toEqual({ file: 'rundll32', args: ['url.dll,FileProtocolHandler', 'http://x/'] });
    expect(openerCommand('linux', { BROWSER: 'firefox --private-window' }, 'http://x/')).toEqual({ file: 'firefox', args: ['--private-window', 'http://x/'] });
    expect(openerCommand('darwin', { BROWSER: '' }, 'http://x/')).toEqual({ file: 'open', args: ['http://x/'] });
  });
});

describe('addressWithoutToken (#815)', () => {
  it('drops the launch token, whatever the query or fragment', () => {
    expect(addressWithoutToken('http://127.0.0.1:4317/?token=abc123_-')).toBe('http://127.0.0.1:4317/');
    expect(addressWithoutToken('http://127.0.0.1:4317/?token=abc&x=1#frag')).toBe('http://127.0.0.1:4317/');
    expect(addressWithoutToken('http://127.0.0.1:4317/')).toBe('http://127.0.0.1:4317/');
  });
});

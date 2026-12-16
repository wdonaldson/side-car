import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

// @AC-F00-6.3 (T052, ADR-0021): a developer installs the tool and it runs entirely on their machine, with their own
// credentials, and no feature needs a hosted or shared component. Three proofs:
//   1. the web UI loads nothing from outside the service that served it (no CDN, font host, analytics);
//   2. the real service listens on loopback only, so no other machine, and no LAN address of this one, reaches it;
//   3. every outbound connection the service process asks for stays on loopback or a unix socket (the
//      network-destination allowlist: with no platform, engine or proxy configured, that is all it may use).
// Part 3 runs the guard against a canary first, so a guard that records nothing cannot pass it.
const repo = fileURLToPath(new URL('../../', import.meta.url));
const guard = pathToFileURL(join(repo, 'e2e/service/net-guard.mjs')).href;
const token = process.env.PRDASH_TOKEN ?? 'e2e-launch-token';

type Destination = { host: string | null; port: number | null; path: string | null };

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);
const allowed = (d: Destination): boolean => d.path !== null || (d.host !== null && LOOPBACK.has(d.host));
const destinations = (file: string): Destination[] =>
  existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Destination) : [];

const until = async <T>(what: string, probe: () => T | undefined | false, ms = 30_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = probe();
    if (v !== undefined && v !== false) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

const stop = (child: ChildProcess): Promise<void> =>
  new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 10_000).unref();
  });

test.describe('standalone @AC-F00-6.3', () => {
  test('the web UI loads nothing from outside the service that served it', async ({ page, baseURL }) => {
    const origin = new URL(baseURL ?? 'http://127.0.0.1').origin;
    const outside: string[] = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.protocol !== 'data:' && u.protocol !== 'blob:' && u.origin !== origin) outside.push(r.url());
    });
    await page.goto(`/?token=${token}`);
    await expect(page.getByText('Nothing to review yet')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(outside).toEqual([]);
  });

  test('the guard records an outbound connection to another host (the canary)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-net-'));
    try {
      const log = join(dir, 'net.log');
      // A name under .invalid never resolves (RFC 6761): the connection is asked for, recorded, and fails in DNS.
      const probe = "import net from 'node:net'; const s = net.connect(443, 'telemetry.example.invalid'); s.on('error', () => process.exit(0));";
      const child = spawn(process.execPath, ['--import', guard, '--input-type=module', '-e', probe], { env: { ...process.env, PRDASH_NET_LOG: log }, stdio: 'ignore' });
      await new Promise<void>((resolve) => child.once('exit', () => resolve()));
      const seen = destinations(log);
      expect(seen).toEqual([{ host: 'telemetry.example.invalid', port: 443, path: null }]);
      expect(seen.every(allowed)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the service listens on loopback only and asks for no outbound connection beyond it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-standalone-'));
    const log = join(dir, 'net.log');
    writeFileSync(log, '');
    const env = { ...process.env, PRDASH_HOME: dir, PRDASH_PORT: '0', PRDASH_NET_LOG: log, FORCE_COLOR: '0' } as Record<string, string>;
    delete env['PRDASH_TOKEN'];
    const child = spawn(process.execPath, ['--import', 'tsx', '--import', guard, join(repo, 'server/src/bin/service.ts')], { cwd: repo, env, stdio: 'ignore' });
    try {
      const infoPath = join(dir, 'run', 'service.json');
      const info = await until('the service file', () => (existsSync(infoPath) ? (JSON.parse(readFileSync(infoPath, 'utf8')) as { port: number; url: string }) : undefined));
      const launchToken = readFileSync(join(dir, 'run', 'token'), 'utf8').trim();

      // 1. It answers on loopback behind its token.
      expect(new URL(info.url).hostname).toBe('127.0.0.1');
      expect((await fetch(`http://127.0.0.1:${info.port}/api/health`)).status).toBe(401);
      expect((await fetch(`http://127.0.0.1:${info.port}/api/health?token=${launchToken}`)).status).toBe(200);

      // 2. No other address of this machine reaches it: a LAN address refuses the connection.
      const lan = Object.values(networkInterfaces()).flatMap((list) => list ?? []).filter((a) => a.family === 'IPv4' && !a.internal);
      for (const a of lan) {
        const reached = await fetch(`http://${a.address}:${info.port}/api/health?token=${launchToken}`, { signal: AbortSignal.timeout(3_000) }).then(() => true, () => false);
        expect(reached, `the service answered on ${a.address}`).toBe(false);
      }
    } finally {
      await stop(child);
    }

    // 3. Whatever it asked to connect to, while starting, serving and stopping, was loopback or a unix socket.
    const asked = destinations(log);
    const outside = asked.filter((d) => !allowed(d));
    rmSync(dir, { recursive: true, force: true });
    expect(outside, `outbound destinations outside loopback: ${JSON.stringify(outside)}`).toEqual([]);
  });
});

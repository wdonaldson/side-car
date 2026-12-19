import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readToken } from '../launch-code.js';
import { launcherEnv, prdashCli, repo, scaled } from './pm2-helpers.js';

// Foreground mode (F00 T079): `npm start` and `prdash run` with no PR run the service and the worker in one process, with
// no PM2 (the spec's "PM2 not installed" edge case). Real processes on a scratch data dir; nothing is left running.

// Windows has no SIGINT for a child process: `kill('SIGINT')` ends it at once, with no exit code and no clean stop. The Ctrl-C
// path (a clean exit 0, both roots stopped) is therefore proven on macOS and Linux only; on Windows these tests start the
// process, check it, and end it, which is all a test can do there (ADR-0020 skips the PM2 suites on Windows for the same reason).
const windows = process.platform === 'win32';
const children: ChildProcess[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const c of children.splice(0)) {
    if (c.exitCode === null && c.signalCode === null) {
      c.kill('SIGKILL');
      await new Promise((r) => c.once('exit', r));
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const scratch = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-foreground-'));
  dirs.push(d);
  return d;
};

interface Run {
  child: ChildProcess;
  out: () => string;
  err: () => string;
  exited: Promise<number | null>;
  ready: () => Promise<void>;
}

/** Starts the foreground process the way `prdash run` does, with its output collected. */
function foreground(dataDir: string, args: string[] = ['run'], entry = 'server/src/bin/prdash.ts'): Run {
  const child = spawn(process.execPath, ['--import', 'tsx', join(repo, entry), ...args], { cwd: repo, env: launcherEnv(dataDir) });
  children.push(child);
  let out = '';
  let err = '';
  child.stdout?.on('data', (d: Buffer) => (out += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (err += d.toString()));
  const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
  const ready = async (): Promise<void> => {
    const deadline = Date.now() + scaled(60_000);
    // The banner is two writes, and a pipe may deliver them as two chunks: ready means the whole banner is in, so no assertion reads between them (#943).
    while (!(out.includes('running in the foreground') && out.includes('Press Ctrl-C to stop.'))) {
      if (child.exitCode !== null) throw new Error(`exited ${child.exitCode} before it was ready:\n${out}\n${err}`);
      if (Date.now() > deadline) throw new Error(`not ready in time:\n${out}\n${err}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  return { child, out: () => out, err: () => err, exited, ready };
}

/** Ctrl-C: a clean exit 0 where the platform can send it, otherwise the process is ended and only its end is awaited. */
async function interrupt(run: Run): Promise<void> {
  run.child.kill(windows ? undefined : 'SIGINT');
  const code = await run.exited;
  if (!windows) expect(code).toBe(0);
}

describe('foreground mode', () => {
  it('runs the service and the worker in one process with no PM2, shows both in `prdash status`, and stops both on Ctrl-C', async () => {
    const dir = scratch();
    const run = foreground(dir);
    await run.ready();
    // Where it is, with no token in it: the terminal's scrollback and any captured log must not hold the launch token (#815).
    expect(run.out()).toMatch(/running in the foreground: http:\/\/127\.0\.0\.1:\d+\/\s/);
    expect(run.out()).not.toMatch(/token=/);
    expect(readToken(dir)).toBeDefined();
    expect(run.out()).not.toContain(readToken(dir) as string);
    expect(run.out()).toMatch(/only while this terminal is open/);

    let status = '';
    for (let i = 0; i < 100 && !/worker\s+running/i.test(status); i++) {
      status = (await prdashCli(launcherEnv(dir), 'status')).stdout;
      if (!/worker\s+running/i.test(status)) await new Promise((r) => setTimeout(r, 200));
    }
    expect(status).toMatch(/service\s+running/i);
    expect(status).toMatch(/worker\s+running/i);
    // One process: both report the same pid.
    expect([...status.matchAll(/pid (\d+)/g)].map((m) => m[1])).toEqual([String(run.child.pid), String(run.child.pid)]);

    await interrupt(run);
    if (windows) return;
    const after = (await prdashCli(launcherEnv(dir), 'status')).stdout;
    expect(after).toMatch(/service\s+stopped/i);
    expect(after).toMatch(/worker\s+(stopped|not running)/i);
  }, scaled(120_000));

  it('serves the sync status and refuses it without the launch token, like the PM2 service (F01 T041)', async () => {
    const dir = scratch();
    const run = foreground(dir);
    await run.ready();
    const url = new URL(/http:\/\/127\.0\.0\.1:\d+\//.exec(run.out())?.[0] ?? '');
    // The token is in the owner-only run/token file, as `prdash open` reads it; it is not in what the process printed.
    const token = readToken(dir) ?? '';
    expect(token).not.toBe('');
    const status = await fetch(`${url.origin}/api/v1/sync/status?token=${token}`);
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ sources: [] });
    expect((await fetch(`${url.origin}/api/v1/sync/status`)).status).toBe(401);
    await interrupt(run);
  }, scaled(120_000));

  it('`npm start` runs the same thing: the script points at the foreground entry, which starts and stops cleanly', async () => {
    const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['start']).toBe('tsx server/src/bin/foreground.ts');
    const run = foreground(scratch(), [], 'server/src/bin/foreground.ts');
    await run.ready();
    await interrupt(run);
  }, scaled(120_000));

  it('refuses a second instance on the same data dir with the "another instance" exit code', async () => {
    const dir = scratch();
    const first = foreground(dir);
    await first.ready();
    const second = foreground(dir);
    expect(await second.exited).toBe(75);
    expect(second.err()).toMatch(/already running/);
    await interrupt(first);
  }, scaled(120_000));

  it('`prdash run <pr>` is still a manual review, and `run` with a flag but no PR is a usage error, not foreground mode', async () => {
    const err = await prdashCli(launcherEnv(scratch()), 'run', '--engine', 'x').catch((e: { stderr: string; code: number }) => e);
    expect(err).toMatchObject({ code: 1 });
    expect((err as { stderr: string }).stderr).toMatch(/Usage: prdash run/);
  }, scaled(60_000));
});

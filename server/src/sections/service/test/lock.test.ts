import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AnotherInstanceError, acquireLock } from '../lock.js';
import { realProcessOps, sameStart, type ProcessOps } from '../processes.js';

// @AC-F00-9.4: only one instance runs jobs. A second worker on the same data dir exits (ADR-0009); a stale lock is taken over.

const dirs: string[] = [];
const kids: ChildProcess[] = [];
afterEach(() => {
  while (kids.length > 0) kids.pop()?.kill('SIGKILL');
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-lock-'));
  dirs.push(d);
  return d;
};
const sleeper = async (): Promise<ChildProcess> => {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  kids.push(c);
  await new Promise((r) => setTimeout(r, 150));
  return c;
};

/** A fake process table, so the rules can be tested without real pids. */
function fakeOps(procs: Record<number, number | null>): ProcessOps {
  const table = new Map(Object.entries(procs).map(([pid, start]) => [Number(pid), start]));
  return {
    alive: (pid) => table.has(pid),
    startedAt: (pid) => table.get(pid) ?? undefined,
    killGroup: (pid) => void table.delete(pid),
  };
}

describe('the single-instance lock', () => {
  it('is taken by the first process and written with its pid and start time', () => {
    const path = join(tmp(), 'worker.lock');
    const lock = acquireLock({ path, pid: 100, processes: fakeOps({ 100: 5_000_000 }), now: () => 6_000_000 });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ pid: 100, startedAt: 5_000_000, acquiredAt: 6_000_000 });
    lock.release();
    expect(existsSync(path)).toBe(false);
  });

  it('refuses a second holder while the first is alive, naming it', () => {
    const path = join(tmp(), 'worker.lock');
    const ops = fakeOps({ 100: 5_000_000, 200: 5_100_000 });
    acquireLock({ path, pid: 100, processes: ops, now: () => 6_000_000 });
    let err: unknown;
    try {
      acquireLock({ path, pid: 200, processes: ops, now: () => 6_000_001 });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AnotherInstanceError);
    expect((err as AnotherInstanceError).holderPid).toBe(100);
    expect((err as Error).message).toMatch(/another .* holds the lock/i);
    expect(JSON.parse(readFileSync(path, 'utf8')).pid).toBe(100);
  });

  it('takes over a lock whose process is dead', () => {
    const path = join(tmp(), 'worker.lock');
    writeFileSync(path, JSON.stringify({ pid: 999, startedAt: 1, acquiredAt: 1 }));
    const lock = acquireLock({ path, pid: 200, processes: fakeOps({ 200: 5_100_000 }), now: () => 6_000_000 });
    expect(JSON.parse(readFileSync(path, 'utf8')).pid).toBe(200);
    lock.release();
  });

  it('takes over a lock whose pid is alive but belongs to a different process (the pid was reused)', () => {
    const path = join(tmp(), 'worker.lock');
    writeFileSync(path, JSON.stringify({ pid: 100, startedAt: 1_000_000, acquiredAt: 1_000_000 }));
    // pid 100 is alive, but it started long after the lock was written: not the process that wrote it.
    const lock = acquireLock({ path, pid: 200, processes: fakeOps({ 100: 9_000_000, 200: 9_500_000 }), now: () => 10_000_000 });
    expect(JSON.parse(readFileSync(path, 'utf8')).pid).toBe(200);
    lock.release();
  });

  it('takes over an unreadable lock file, and does not delete a lock that was taken from it since', () => {
    const path = join(tmp(), 'worker.lock');
    writeFileSync(path, 'not json');
    const ops = fakeOps({ 200: 1, 300: 2 });
    const lock = acquireLock({ path, pid: 200, processes: ops, now: () => 5 });
    writeFileSync(path, JSON.stringify({ pid: 300, startedAt: 2, acquiredAt: 6 })); // someone else holds it now
    lock.release();
    expect(JSON.parse(readFileSync(path, 'utf8')).pid).toBe(300);
  });

  it('works with real processes: alive, started at a time the system reports, killed as a group', async () => {
    const child = await sleeper();
    const pid = child.pid as number;
    expect(realProcessOps.alive(pid)).toBe(true);
    const started = realProcessOps.startedAt(pid);
    if (process.platform !== 'win32') {
      expect(started).toBeDefined();
      expect(sameStart(started as number, Date.now() - 1000, 10_000)).toBe(true);
    }
    const path = join(tmp(), 'worker.lock');
    writeFileSync(path, JSON.stringify({ pid, startedAt: started ?? 0, acquiredAt: Date.now() }));
    expect(() => acquireLock({ path, pid: process.pid, processes: realProcessOps, now: Date.now })).toThrow(AnotherInstanceError);
    child.kill('SIGKILL');
    await new Promise((r) => child.once('exit', r));
    const lock = acquireLock({ path, pid: process.pid, processes: realProcessOps, now: Date.now });
    lock.release();
  });
});

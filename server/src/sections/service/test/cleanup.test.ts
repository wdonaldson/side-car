import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Principal, Ulid } from '@prdash/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { WorktreeRootError, startupCleanup } from '../cleanup.js';
import { realProcessOps, type ProcessOps } from '../processes.js';
import { MIGRATIONS, createJobQueue, createSqliteJobStore, createUlids, openMemoryStorage } from '../../storage/index.js';

// @AC-F00-9.4: orphaned processes and worktrees are cleaned on start; nothing outside the worktree root is ever touched.

const T0 = Date.parse('2026-03-02T10:00:00Z');
const DAY = 24 * 3600_000;
const who: Principal = { id: '01HZZZZZZZZZZZZZZZZZZZZZZZ' as Ulid, kind: 'local' };
void MIGRATIONS;

const dirs: string[] = [];
const kids: ChildProcess[] = [];
afterEach(() => {
  while (kids.length > 0) kids.pop()?.kill('SIGKILL');
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-clean-'));
  dirs.push(d);
  return d;
};

function rig() {
  const clock = { now: T0 };
  const db = openMemoryStorage();
  const ulid = createUlids({ now: () => clock.now });
  const queue = createJobQueue({ store: createSqliteJobStore(db), now: () => clock.now, ulid });
  return { queue, clock };
}
const logs: { evt: string; data: unknown }[] = [];
const log = { info: (evt: string, data?: unknown) => void logs.push({ evt, data }) };

describe('start-up cleanup: expired leases', () => {
  it('puts every job a dead worker held back on the queue, once, and reports them', async () => {
    const { queue } = rig();
    const dir = tmp();
    await queue.enqueue('review.run', 1, {}, who);
    await queue.lease(['review.run'], 'dead', 600_000);
    const report = await startupCleanup({ queue, processes: realProcessOps, now: () => T0, worktreeRoot: join(dir, 'worktrees'), registeredWorktrees: () => [], tempRoots: [], log });
    expect(report.recoveredJobs).toHaveLength(1);
    expect(report.recoveredJobs[0]).toMatchObject({ state: 'queued', attempt: 1 });
  });
});

describe('start-up cleanup: orphan engine processes', () => {
  const sleeper = async (): Promise<ChildProcess> => {
    const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
    kids.push(c);
    await new Promise((r) => setTimeout(r, 150));
    return c;
  };
  const gone = async (pid: number): Promise<boolean> => {
    for (let i = 0; i < 40; i++) {
      if (!realProcessOps.alive(pid)) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  };

  it('kills the process group of an engine the dead worker started, when pid and start time match the job row', async () => {
    if (process.platform === 'win32') return;
    const { queue } = rig();
    const child = await sleeper();
    const pid = child.pid as number;
    await queue.enqueue('review.run', 1, {}, who);
    const l = await queue.lease(['review.run'], 'dead', 600_000);
    await l?.attachChild(pid, realProcessOps.startedAt(pid) ?? T0);
    const report = await startupCleanup({ queue, processes: realProcessOps, now: () => T0, worktreeRoot: join(tmp(), 'w'), registeredWorktrees: () => [], tempRoots: [], log });
    expect(report.killedOrphans).toEqual([pid]);
    expect(await gone(pid)).toBe(true);
  });

  it('leaves a process alone when the pid now belongs to something else (a different start time)', async () => {
    if (process.platform === 'win32') return;
    const { queue } = rig();
    const child = await sleeper();
    const pid = child.pid as number;
    await queue.enqueue('review.run', 1, {}, who);
    const l = await queue.lease(['review.run'], 'dead', 600_000);
    await l?.attachChild(pid, (realProcessOps.startedAt(pid) ?? T0) - 3 * DAY); // recorded long before this pid started
    const report = await startupCleanup({ queue, processes: realProcessOps, now: () => T0, worktreeRoot: join(tmp(), 'w'), registeredWorktrees: () => [], tempRoots: [], log });
    expect(report.killedOrphans).toEqual([]);
    expect(realProcessOps.alive(pid)).toBe(true);
  });

  it('does nothing about a recorded process that already exited', async () => {
    const { queue } = rig();
    const dead: ProcessOps = { alive: () => false, startedAt: () => undefined, killGroup: () => { throw new Error('must not be called'); } };
    await queue.enqueue('review.run', 1, {}, who);
    const l = await queue.lease(['review.run'], 'dead', 600_000);
    await l?.attachChild(424242, T0);
    const report = await startupCleanup({ queue, processes: dead, now: () => T0, worktreeRoot: join(tmp(), 'w'), registeredWorktrees: () => [], tempRoots: [], log });
    expect(report.killedOrphans).toEqual([]);
    expect(report.recoveredJobs).toHaveLength(1);
  });
});

describe('start-up cleanup: worktrees', () => {
  function layout() {
    const base = tmp();
    const root = join(base, 'worktrees');
    mkdirSync(join(root, 'pr-1'), { recursive: true });
    mkdirSync(join(root, 'pr-2'), { recursive: true });
    mkdirSync(join(root, 'stale'), { recursive: true });
    writeFileSync(join(root, 'stale', 'file.txt'), 'x');
    const outside = join(base, 'users-checkout');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'precious.txt'), 'keep');
    return { base, root, outside };
  }

  it('removes worktrees the registry does not know, keeps the registered ones', async () => {
    const { queue } = rig();
    const { root } = layout();
    const report = await startupCleanup({ queue, processes: realProcessOps, now: () => T0, worktreeRoot: root, registeredWorktrees: () => [join(root, 'pr-1'), join(root, 'pr-2')], tempRoots: [], log });
    expect(report.removedWorktrees).toEqual([join(root, 'stale')]);
    expect(existsSync(join(root, 'stale'))).toBe(false);
    expect(existsSync(join(root, 'pr-1'))).toBe(true);
    expect(existsSync(join(root, 'pr-2'))).toBe(true);
  });

  it('never touches anything outside the worktree root: not a registry path outside it, not a symlink out of it', async () => {
    const { queue } = rig();
    const { root, outside, base } = layout();
    symlinkSync(outside, join(root, 'link-to-checkout'));
    const report = await startupCleanup({ queue, processes: realProcessOps, now: () => T0, worktreeRoot: root, registeredWorktrees: () => [outside], tempRoots: [], log });
    expect(report.removedWorktrees.sort()).toEqual([join(root, 'pr-1'), join(root, 'pr-2'), join(root, 'stale')].sort());
    expect(existsSync(join(outside, 'precious.txt'))).toBe(true);
    expect(existsSync(join(root, 'link-to-checkout'))).toBe(true); // a link is not a worktree: left alone, not followed
    expect(existsSync(base)).toBe(true);
  });

  it('refuses a worktree root that is relative, the filesystem root, or the home directory, and removes nothing', async () => {
    const { queue } = rig();
    for (const bad of ['', 'worktrees', '/', '/tmp/..']) {
      await expect(
        startupCleanup({ queue, processes: realProcessOps, now: () => T0, worktreeRoot: bad, registeredWorktrees: () => [], tempRoots: [], log }),
      ).rejects.toBeInstanceOf(WorktreeRootError);
    }
    // The home directory itself, or a folder that contains it, is never a worktree root.
    const base = tmp();
    const home = join(base, 'home', 'me');
    mkdirSync(home, { recursive: true });
    for (const bad of [home, join(base, 'home')]) {
      await expect(startupCleanup({ queue, processes: realProcessOps, now: () => T0, worktreeRoot: bad, registeredWorktrees: () => [], tempRoots: [], log, homeDir: home })).rejects.toBeInstanceOf(WorktreeRootError);
    }
    expect(existsSync(home)).toBe(true);
  });

  it('does nothing when the root does not exist yet', async () => {
    const { queue } = rig();
    const report = await startupCleanup({ queue, processes: realProcessOps, now: () => T0, worktreeRoot: join(tmp(), 'never-made'), registeredWorktrees: () => [], tempRoots: [], log });
    expect(report.removedWorktrees).toEqual([]);
  });

  it('removes temp and context folders older than a day, and only inside the temp roots', async () => {
    const { queue } = rig();
    const base = tmp();
    const temp = join(base, 'tmp');
    mkdirSync(join(temp, 'old-run'), { recursive: true });
    mkdirSync(join(temp, 'fresh-run'), { recursive: true });
    const old = new Date(T0 - 2 * DAY);
    utimesSync(join(temp, 'old-run'), old, old);
    const report = await startupCleanup({ queue, processes: realProcessOps, now: () => T0, worktreeRoot: join(base, 'wt'), registeredWorktrees: () => [], tempRoots: [temp], log });
    expect(report.removedTemp).toEqual([join(temp, 'old-run')]);
    expect(existsSync(join(temp, 'fresh-run'))).toBe(true);
    expect(existsSync(temp)).toBe(true);
  });

  it('logs what it removed by path and count, never file contents', async () => {
    logs.length = 0;
    const { queue } = rig();
    const { root } = layout();
    await startupCleanup({ queue, processes: realProcessOps, now: () => T0, worktreeRoot: root, registeredWorktrees: () => [], tempRoots: [], log });
    expect(JSON.stringify(logs)).not.toContain('file.txt');
    expect(logs.map((l) => l.evt)).toContain('cleanup.done');
  });
});

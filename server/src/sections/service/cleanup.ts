import { lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import type { JobRecord } from '@prdash/contracts';
import type { JobQueueAdmin } from '../storage/index.js';
import { sameStart, type ProcessOps } from './processes.js';

/**
 * Start-up cleanup, before the worker leases anything (ADR-0009). In order:
 * 1. kill engine processes a dead worker left, by process group, only when pid and start time match the job row;
 * 2. put every held lease back on the queue (once; a second interruption fails the job);
 * 3. remove worktrees the registry does not know, and temp and context folders older than a day.
 * Everything that is removed is a direct child of a configured root, a real directory (never a symlink, never
 * followed), so nothing outside the worktree root is ever touched.
 */

export class WorktreeRootError extends Error {
  constructor(root: string, why: string) {
    super(`Refusing to clean "${root}": ${why}. Set a worktree root of its own, such as <data dir>/worktrees.`);
    this.name = 'WorktreeRootError';
  }
}

const DAY_MS = 24 * 3_600_000;

export interface CleanupDeps {
  queue: JobQueueAdmin;
  processes: ProcessOps;
  now: () => number;
  /** The configured worktree root. */
  worktreeRoot: string;
  /** Worktree paths the workspace registry knows. Anything else under the root is stale. */
  registeredWorktrees: () => readonly string[];
  /** Temp and context folders (`<data dir>/tmp`, and so on): children older than a day go. */
  tempRoots: readonly string[];
  log: { info(evt: string, data?: unknown): void };
  homeDir?: string;
}

export interface CleanupReport {
  recoveredJobs: JobRecord[];
  killedOrphans: number[];
  removedWorktrees: string[];
  removedTemp: string[];
}

/** A root must be absolute and normalized, not the filesystem root, and neither the home directory nor a folder that holds it. */
export function checkRoot(root: string, home: string): string {
  if (root === '' || !isAbsolute(root)) throw new WorktreeRootError(root, 'the root must be an absolute path');
  if (normalize(root) !== root.replace(/[\\/]+$/, '') && resolve(root) !== root) throw new WorktreeRootError(root, 'the root is not a normalized path');
  const abs = resolve(root);
  if (abs === resolve(abs, '..') || abs === sep) throw new WorktreeRootError(root, 'that is the filesystem root');
  const rel = relative(abs, resolve(home));
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) throw new WorktreeRootError(root, 'that is the home directory or a folder that contains it');
  return abs;
}

/** Direct children of `root` that are real directories (symlinks and files are skipped, never followed). */
export function realChildren(root: string): string[] {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    const path = join(root, name);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (st?.isDirectory() === true && !st.isSymbolicLink()) out.push(path);
  }
  return out;
}

const insideRoot = (root: string, child: string): boolean => {
  const rel = relative(root, child);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.includes(sep);
};

export async function startupCleanup(deps: CleanupDeps): Promise<CleanupReport> {
  const root = checkRoot(deps.worktreeRoot, deps.homeDir ?? homedir());
  const now = deps.now();

  // 1. Orphans first: recovery clears the child fields the job rows hold.
  const killedOrphans: number[] = [];
  for (const child of await deps.queue.listChildren()) {
    if (!deps.processes.alive(child.pid)) continue;
    const actual = deps.processes.startedAt(child.pid);
    if (actual === undefined || !sameStart(actual, child.startedAt)) continue; // the pid is someone else's now
    deps.processes.killGroup(child.pid);
    killedOrphans.push(child.pid);
  }

  // 2. Leases.
  const recoveredJobs = await deps.queue.recoverHeld();

  // 3. Worktrees and temp folders.
  const removedWorktrees: string[] = [];
  const known = new Set(deps.registeredWorktrees().map((p) => resolve(p)));
  let realRoot: string | undefined;
  try {
    realRoot = realpathSync(root);
  } catch {
    realRoot = undefined; // the root does not exist yet
  }
  if (realRoot !== undefined) {
    for (const path of realChildren(realRoot)) {
      if (!insideRoot(realRoot, path) || known.has(path) || known.has(join(root, path.slice(realRoot.length + 1)))) continue;
      rmSync(path, { recursive: true, force: true });
      removedWorktrees.push(join(root, path.slice(realRoot.length + 1)));
    }
  }

  const removedTemp: string[] = [];
  for (const tempRoot of deps.tempRoots) {
    const base = resolve(tempRoot);
    let realBase: string;
    try {
      realBase = realpathSync(base);
    } catch {
      continue;
    }
    for (const path of realChildren(realBase)) {
      const st = lstatSync(path, { throwIfNoEntry: false });
      if (!st || !insideRoot(realBase, path) || now - st.mtimeMs <= DAY_MS) continue;
      rmSync(path, { recursive: true, force: true });
      removedTemp.push(join(base, path.slice(realBase.length + 1)));
    }
  }

  deps.log.info('cleanup.done', {
    recovered: recoveredJobs.length,
    killedOrphans: killedOrphans.length,
    removedWorktrees: removedWorktrees.length,
    removedTemp: removedTemp.length,
    worktrees: removedWorktrees,
  });
  return { recoveredJobs, killedOrphans, removedWorktrees, removedTemp };
}

import { closeSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { sameStart, type ProcessOps } from './processes.js';

/**
 * The single-instance lock (ADR-0009): `<dataDir>/run/worker.lock` holds the pid and start time of the process that
 * owns it. A second process on the same data dir gets `AnotherInstanceError` and exits with EXIT_ANOTHER_INSTANCE,
 * which PM2 does not restart. A lock whose process is dead, or whose pid now belongs to a different process (the
 * start time does not match), is stale and is taken over.
 */

/** PM2 `stop_exit_codes` lists this, so a duplicate worker or service is stopped, not restarted in a loop. */
export const EXIT_ANOTHER_INSTANCE = 75;

export class AnotherInstanceError extends Error {
  constructor(readonly name_: string, readonly holderPid: number) {
    super(`Another ${name_} holds the lock (pid ${holderPid}). Not starting a second one.`);
    this.name = 'AnotherInstanceError';
  }
}

interface LockFile { pid: number; startedAt: number; acquiredAt: number }

export interface Lock { release(): void }

export interface LockOptions {
  path: string;
  /** What the lock guards, for the message: "worker" or "service". */
  name?: string;
  pid: number;
  processes: ProcessOps;
  now: () => number;
}

const read = (path: string): LockFile | undefined => {
  try {
    const v = JSON.parse(readFileSync(path, 'utf8')) as Partial<LockFile>;
    return typeof v.pid === 'number' && typeof v.startedAt === 'number' ? { pid: v.pid, startedAt: v.startedAt, acquiredAt: v.acquiredAt ?? 0 } : undefined;
  } catch {
    return undefined;
  }
};

export function acquireLock(opts: LockOptions): Lock {
  const { path, processes } = opts;
  const mine: LockFile = { pid: opts.pid, startedAt: processes.startedAt(opts.pid) ?? opts.now(), acquiredAt: opts.now() };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(path, 'wx', 0o600); // exclusive: exactly one process creates it
      try {
        writeSync(fd, JSON.stringify(mine));
      } finally {
        closeSync(fd);
      }
      return {
        release() {
          const now = read(path);
          if (now && now.pid === mine.pid && now.startedAt === mine.startedAt) rmSync(path, { force: true }); // only our own
        },
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    const held = read(path);
    if (held && held.pid !== opts.pid && processes.alive(held.pid)) {
      const actual = processes.startedAt(held.pid);
      if (actual === undefined || sameStart(actual, held.startedAt)) throw new AnotherInstanceError(opts.name ?? 'worker', held.pid);
    }
    rmSync(path, { force: true }); // stale: dead process, reused pid, or unreadable
  }
  throw new Error(`Could not take the lock at ${path}.`);
}

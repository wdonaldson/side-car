import { execFileSync } from 'node:child_process';
import { setPriority as osSetPriority } from 'node:os';

/** What the lock and the start-up cleanup need to know about other processes. Replaced by a fake in tests. */
export interface ProcessOps {
  alive(pid: number): boolean;
  /** When the process started (epoch ms), or undefined when the system cannot say (the process is gone, or Windows). */
  startedAt(pid: number): number | undefined;
  /** Kills the process and every process in its group. */
  killGroup(pid: number): void;
  /** Sets the nice level of a process (ADR-0009: engine processes run at 10). Optional so a fake can leave it out. */
  setPriority?(pid: number, nice: number): void;
}

/** A pid can be reused by another process; two start times closer than this are the same process (`ps` has 1 s resolution). */
export const START_TOLERANCE_MS = 2_000;
export const sameStart = (a: number, b: number, tolerance: number = START_TOLERANCE_MS): boolean => Math.abs(a - b) <= tolerance;

export const realProcessOps: ProcessOps = {
  alive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EPERM'; // alive, but not ours to signal
    }
  },
  startedAt(pid) {
    if (process.platform === 'win32' || !Number.isInteger(pid) || pid <= 0) return undefined;
    try {
      const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      const t = Date.parse(out);
      return Number.isNaN(t) ? undefined : t;
    } catch {
      return undefined;
    }
  },
  setPriority(pid, nice) {
    if (!Number.isInteger(pid) || pid <= 1) return;
    osSetPriority(pid, nice);
  },
  killGroup(pid) {
    if (!Number.isInteger(pid) || pid <= 1) return;
    try {
      if (process.platform === 'win32') process.kill(pid, 'SIGKILL');
      else process.kill(-pid, 'SIGKILL'); // the group the engine leads (it is spawned detached)
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
  },
};

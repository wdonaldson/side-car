import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Pause all (ADR-0009): the file `<dataDir>/PAUSE`. The worker checks it before every lease, so it works with the service down. */
export const pausePath = (dataDir: string): string => join(dataDir, 'PAUSE');
export const isPaused = (dataDir: string): boolean => existsSync(pausePath(dataDir));

export function setPaused(dataDir: string, paused: boolean, now: number = Date.now()): void {
  const path = pausePath(dataDir);
  if (paused) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ pausedAt: now }));
  } else rmSync(path, { force: true });
}

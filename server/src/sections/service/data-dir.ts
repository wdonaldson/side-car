import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where PR Review Dash keeps its data (ADR-0002): `PRDASH_HOME` (read by a launcher, passed in), else `~/.review-queue`. */
export function resolveDataDir(env: Readonly<Record<string, string | undefined>>, home: string = homedir()): string {
  const set = env['PRDASH_HOME'];
  return set !== undefined && set !== '' ? set : join(home, '.review-queue');
}

export const logsDir = (dataDir: string): string => join(dataDir, 'logs');
export const runDir = (dataDir: string): string => join(dataDir, 'run');
export const serviceInfoPath = (dataDir: string): string => join(runDir(dataDir), 'service.json');
/** The launch token (ADR-0020): owner-only, rewritten with a new value at every service start. `prdash open` reads it. */
export const tokenPath = (dataDir: string): string => join(runDir(dataDir), 'token');

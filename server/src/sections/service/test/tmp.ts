import { rmSync } from 'node:fs';

/**
 * Removes a temporary data folder. On Windows an open SQLite file cannot be deleted (EBUSY) until its handle is
 * closed; a test that leaves one open must not fail its run for the cleanup, and the runner's temp folder goes away
 * with the job. Everywhere else a failure to clean up is a real failure.
 */
export function removeDir(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (e) {
    if (process.platform !== 'win32') throw e;
  }
}

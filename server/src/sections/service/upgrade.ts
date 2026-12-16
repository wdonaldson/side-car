import { MigrationFailedError, NewerDatabaseError } from '../storage/index.js';
import type { DrainResult } from './drain.js';
import { assertNotNewer, type DatabaseCheck } from './version-guard.js';

/**
 * `prdash upgrade` (ADR-0020), as a sequence over ports so every order and failure can be tested without PM2:
 *
 *   1. check   the database is not newer than this build (read-only; a refusal changes nothing)
 *   2. drain   the running worker finishes what it is running and takes no more (ADR-0009); on a timeout nothing changed
 *   3. stop    the service and the worker
 *   4. migrate back up first, verify, apply; a failed migration is restored from that backup (ADR-0010)
 *   5. start   the new code, on the upgraded database
 *
 * The worker is drained before it is stopped because a stopped worker cannot finish its reviews.
 */
export interface UpgradePorts {
  check(): DatabaseCheck;
  drain(): Promise<DrainResult>;
  stop(): Promise<void>;
  migrate(): Promise<{ from: number; to: number; backupPath: string | null }>;
  start(): Promise<{ url: string }>;
  say(message: string): void;
}

export type UpgradeResult =
  | { kind: 'done'; url: string; from: number; to: number; migrated: boolean; backupPath: string | null }
  | { kind: 'refused-newer'; error: NewerDatabaseError }
  | { kind: 'drain-timeout'; running: number; waitedMs: number }
  /** The database was restored from its backup (when there was one); the service and the worker are stopped. */
  | { kind: 'migration-failed'; error: MigrationFailedError };

export async function runUpgrade(p: UpgradePorts): Promise<UpgradeResult> {
  const check = p.check();
  if (check.kind === 'newer') {
    try {
      assertNotNewer(check);
    } catch (e) {
      return { kind: 'refused-newer', error: e as NewerDatabaseError };
    }
  }

  const drained = await p.drain();
  if (drained.kind === 'timeout') return { kind: 'drain-timeout', running: drained.running, waitedMs: drained.waitedMs };

  p.say('Stopping the service and the worker...');
  await p.stop();

  const needsMigration = check.kind === 'needs-migration' || check.kind === 'new';
  let from = check.kind === 'new' ? 0 : check.schema;
  let to = from;
  let backupPath: string | null = null;
  if (needsMigration) {
    p.say(check.kind === 'new' ? `Creating the database (schema ${check.known})...` : `Backing up and upgrading the database from schema ${from} to ${check.known}...`);
    try {
      ({ from, to, backupPath } = await p.migrate());
    } catch (e) {
      if (e instanceof MigrationFailedError) return { kind: 'migration-failed', error: e };
      if (e instanceof NewerDatabaseError) return { kind: 'refused-newer', error: e };
      throw e;
    }
  }

  p.say('Starting the new version...');
  const { url } = await p.start();
  return { kind: 'done', url, from, to, migrated: needsMigration, backupPath };
}

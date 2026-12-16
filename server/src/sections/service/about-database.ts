import { join } from 'node:path';
import type { Migration } from '@prdash/contracts';
import type { SchemaInfo } from '@prdash/shared';
import { readMigrationHistory } from '../storage/index.js';
import { checkDatabaseVersion } from './version-guard.js';

const LATEST = 5;

/**
 * What About and Settings show of the database (AC-F00-6.1, T049): the schema it is at, the schema this build knows, where
 * the two stand (ADR-0020), and the latest migrations. Read-only, like the version guard it is built on: a request never
 * migrates, backs up or writes. `undefined` when there is no database yet.
 */
export function describeDatabase(deps: { dataDir: string; migrations: readonly Migration[]; appVersion: string }): SchemaInfo | undefined {
  const check = checkDatabaseVersion(deps);
  if (check.kind === 'new') return undefined;
  const state = check.kind === 'needs-migration' ? 'migrations-pending' : check.kind;
  return {
    version: check.schema,
    known: check.known,
    state,
    ...(check.lastOpenedBy === undefined ? {} : { lastOpenedBy: check.lastOpenedBy }),
    migrations: readMigrationHistory(join(deps.dataDir, 'review-queue.db'), LATEST),
  };
}

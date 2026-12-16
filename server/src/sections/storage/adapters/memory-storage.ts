import Database from 'better-sqlite3';
import { MIGRATIONS } from '../migrations/index.js';

/** A SQLite database handle. Exported as a type so other sections' tests can hold one without importing the driver. */
export type Db = Database.Database;

/**
 * A fresh in-memory database with every migration applied, for tests of anything that sits on SQLite. It skips the
 * backup and verify steps of `openStorage` (nothing to lose); never use it for real data.
 */
export function openMemoryStorage(migrations = MIGRATIONS): Db {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  for (const m of migrations) db.exec(m.up);
  return db;
}

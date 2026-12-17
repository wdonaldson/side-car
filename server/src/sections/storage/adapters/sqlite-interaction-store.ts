import type { InteractionRecord, InteractionRecordKind, InteractionStore } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

interface Raw { owner_id: string; pr_key: string; id: string; kind: string; at: number; summary: string }

/** The interaction record over the `pr_interaction` table (F02 T023, AC-F02-7.1). Rows are only ever added. */
export function createSqliteInteractionStore(db: Database.Database): InteractionStore {
  return promisified<InteractionStore>(createSqliteInteractionTx(db));
}

/** The same store, synchronous: what a unit of work hands out, so a write joins the unit's transaction. */
export function createSqliteInteractionTx(db: Database.Database): Sync<InteractionStore> {
  const insert = db.prepare('INSERT OR IGNORE INTO pr_interaction (owner_id, pr_key, id, kind, at, summary) VALUES (@ownerId, @prKey, @id, @kind, @at, @summary)');
  const list = db.prepare('SELECT * FROM pr_interaction WHERE owner_id = ? AND pr_key = ? ORDER BY at, id');
  return {
    record: (row) => void insert.run(row),
    list: (ownerId, prKey) =>
      (list.all(ownerId, prKey) as Raw[]).map((r): InteractionRecord => ({ ownerId: r.owner_id, prKey: r.pr_key, id: r.id, kind: r.kind as InteractionRecordKind, at: r.at, summary: r.summary })),
  };
}

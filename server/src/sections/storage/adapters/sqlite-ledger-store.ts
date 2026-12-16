import type { BillingSource, LedgerEntry, LedgerKind, LedgerStore, LedgerTx, NewLedgerEntry, Trigger, Ulid } from '@prdash/contracts';
import type Database from 'better-sqlite3';

/** Joins a run's scope keys into the `scope_path` column. A prefix of it names a source, project or repo. */
export const SCOPE_SEPARATOR = ' > ';

export interface SqliteLedgerDeps {
  db: Database.Database;
  ulid: () => Ulid;
  /** The user's local day for a time, `YYYY-MM-DD` (`Clock.localDay`). */
  localDay: (at: number) => string;
}

interface Raw {
  seq: number; created_at: number; owner_id: string; run_id: string; kind: string; micros: number; scope_path: string;
  pr_key: string; billing_src: string; trigger: string; note: string | null; resets_at: number | null;
}

const toEntry = (r: Raw): LedgerEntry => ({
  seq: r.seq,
  at: r.created_at,
  ownerId: r.owner_id,
  runId: r.run_id,
  kind: r.kind as LedgerKind,
  micros: r.micros,
  scopeKeys: r.scope_path.split(SCOPE_SEPARATOR),
  prKey: r.pr_key,
  billing: r.billing_src as BillingSource,
  trigger: r.trigger as Trigger,
  ...(r.note === null ? {} : { note: r.note as 'lost' | 'plan-limit' }),
  ...(r.note === 'plan-limit' ? { resetsAt: r.resets_at } : {}),
});

/**
 * The cost ledger over the `cost_ledger` table. `atomically` is `BEGIN IMMEDIATE`; called inside the job queue's
 * transaction on the same connection it becomes a savepoint of it, so a reservation or settlement and the job's state
 * change are kept or dropped together. Rows are only ever inserted. `entries()` reads every row: bounding it to a recent
 * window plus open runs is for when the table is large.
 */
export function createSqliteLedgerStore(deps: SqliteLedgerDeps): LedgerStore {
  const { db } = deps;
  const insert = db.prepare(
    `INSERT INTO cost_ledger (id, owner_id, run_id, kind, micros, billing_src, scope_path, local_day, created_at, pr_key, "trigger", note, resets_at)
     VALUES (@id, @owner_id, @run_id, @kind, @micros, @billing_src, @scope_path, @local_day, @created_at, @pr_key, @trigger, @note, @resets_at)`,
  );
  const all = db.prepare(
    `SELECT rowid AS seq, created_at, owner_id, run_id, kind, micros, scope_path, pr_key, billing_src, "trigger" AS trigger, note, resets_at
     FROM cost_ledger ORDER BY rowid`,
  );
  const entries = (): readonly LedgerEntry[] => (all.all() as Raw[]).map(toEntry);

  const tx: LedgerTx = {
    entries,
    append(e: NewLedgerEntry): LedgerEntry {
      const info = insert.run({
        id: deps.ulid(), owner_id: e.ownerId, run_id: e.runId, kind: e.kind, micros: e.micros, billing_src: e.billing,
        scope_path: e.scopeKeys.join(SCOPE_SEPARATOR), local_day: deps.localDay(e.at), created_at: e.at, pr_key: e.prKey,
        trigger: e.trigger, note: e.note ?? null, resets_at: e.resetsAt ?? null,
      });
      return { ...e, scopeKeys: [...e.scopeKeys], seq: Number(info.lastInsertRowid) };
    },
  };

  return {
    atomically: <T>(fn: (t: LedgerTx) => T): T => db.transaction(fn).immediate(tx),
    read: (fn) => fn({ entries }),
  };
}

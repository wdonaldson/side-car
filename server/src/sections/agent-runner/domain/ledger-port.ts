import type { BillingSource } from '@prdash/contracts';

/**
 * The persistence port for the cost ledger (ADR-0015). Pure types: the SQLite adapter (later, in `storage`)
 * runs `atomically` in `BEGIN IMMEDIATE`; the in-memory adapter (tests) copies and rolls back. The ledger is
 * append-only: rows are never updated or deleted.
 *
 * Row kinds and what `micros` means on each:
 * - `reserve`: the P90 held for the run (0 when there is no dollar basis).
 * - `settle`: the actual charge for the run, which replaces the reservation (the difference is released).
 * - `release`: the run did not happen or used nothing; `micros` is 0.
 * - `adjust`: a note that changes how a run or the plan is treated. `note: 'lost'` closes a run whose result
 *   was lost and keeps its reservation as the charge (`micros` repeats the reservation);
 *   `note: 'plan-limit'` records a subscription usage-limit event (`micros` is 0, `resetsAt` is epoch ms or null).
 */
export type LedgerKind = 'reserve' | 'settle' | 'release' | 'adjust';
export type Trigger = 'unattended' | 'manual';

export interface LedgerEntry {
  /** Assigned by the store, ascending. */
  readonly seq: number;
  /** Epoch milliseconds. */
  readonly at: number;
  readonly runId: string;
  readonly kind: LedgerKind;
  readonly micros: number;
  /** Every scope the run belongs to: `global`, `source:<id>`, `project:<source>/<id>`, `repo:<org/repo>`. */
  readonly scopeKeys: readonly string[];
  /** `org/repo#number`, for the per-PR cap. */
  readonly prKey: string;
  readonly billing: BillingSource;
  readonly trigger: Trigger;
  readonly note?: 'lost' | 'plan-limit';
  readonly resetsAt?: number | null;
}

export type NewLedgerEntry = Omit<LedgerEntry, 'seq'>;

export interface LedgerTx {
  /** All rows, oldest first. An adapter may bound this to a recent window plus every still-open run. */
  entries(): readonly LedgerEntry[];
  append(entry: NewLedgerEntry): LedgerEntry;
}

export interface LedgerStore {
  /** Runs `fn` as one write transaction; if it throws, nothing it appended is kept. Synchronous, like better-sqlite3. */
  atomically<T>(fn: (tx: LedgerTx) => T): T;
  /** A read-only view. */
  read<T>(fn: (tx: Pick<LedgerTx, 'entries'>) => T): T;
}

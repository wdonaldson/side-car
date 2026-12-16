// Storage ports. Section: storage. See ADR-0010 and ADR-0019 (hosted seam).
// Domain code sees only these async ports; better-sqlite3 lives behind them.

export const STORAGE_CONTRACT_VERSION = '1.0.0';

export type Ulid = string & { readonly __brand: 'ulid' };
export type PrKey = string & { readonly __brand: 'pr-key' };   // 'gh:github.com/acme/api#123'

/** Who is asking. Phase 1: one local principal created at first start. */
export interface Principal { id: Ulid; kind: 'local' }

export interface Clock { now(): number /* UTC ms */; localDay(at?: number): string }
export interface Ids { ulid(): Ulid }

/**
 * Runs a synchronous callback in one transaction. The callback may not await:
 * better-sqlite3 transactions cannot span an await, and a Postgres adapter would
 * implement the same shape with BEGIN … COMMIT.
 */
export interface UnitOfWork {
  run<T>(fn: (tx: TxHandles) => T): Promise<T>;
  runImmediate<T>(fn: (tx: TxHandles) => T): Promise<T>; // BEGIN IMMEDIATE, for leases and budget reservations
}

/** Each section registers its repositories here; a section can only reach its own. */
export interface TxHandles { repo<R>(name: string): R }

/** Shape every repository follows. Reads are async; writes happen inside a UnitOfWork. */
export interface Repository<Row, Key> {
  get(key: Key, who?: Principal): Promise<Row | undefined>;
  list(query: Record<string, unknown>, who?: Principal): Promise<Row[]>;
}

export interface Migration {
  version: number;                 // numbered, forward-only
  section: string;                 // owning section
  up: string;                      // portable SQL
}

export interface MigrationRunner {
  pending(): Promise<Migration[]>;
  /** Takes a backup first, applies all pending in one transaction, restores the backup on failure. */
  migrate(): Promise<{ from: number; to: number; backupPath: string }>;
}

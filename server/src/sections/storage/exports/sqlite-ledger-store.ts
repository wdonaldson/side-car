// The public surface of `storage` for sqlite-ledger-store (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { SCOPE_SEPARATOR, createSqliteLedgerStore } from '../adapters/sqlite-ledger-store.js';
export type { SqliteLedgerDeps } from '../adapters/sqlite-ledger-store.js';

// The public surface of `storage` for sqlite-interaction-store (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { createSqliteInteractionStore, createSqliteInteractionTx } from '../adapters/sqlite-interaction-store.js';

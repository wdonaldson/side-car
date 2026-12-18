// The public surface of `storage` for sqlite-directory-store (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { createSqliteDirectoryStore, createSqliteDirectoryTx } from '../adapters/sqlite-directory-store.js';

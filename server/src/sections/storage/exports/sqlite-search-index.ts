// The public surface of `storage` for sqlite-search-index (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { createSqliteSearchIndex, createSqliteSearchIndexTx, toMatchQuery } from '../adapters/sqlite-search-index.js';

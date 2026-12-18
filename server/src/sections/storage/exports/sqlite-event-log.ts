// The public surface of `storage` for sqlite-event-log (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { createSqliteEventLog, createSqliteEventLogTx } from '../adapters/sqlite-event-log.js';

// The public surface of `storage` for memory-storage (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { openMemoryStorage } from '../adapters/memory-storage.js';
export type { Db } from '../adapters/memory-storage.js';

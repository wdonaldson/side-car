// The public surface of `storage` for sqlite-unit-of-work (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { REPOSITORIES, createUnitOfWork, registerStorageRepositories } from '../adapters/sqlite-unit-of-work.js';
export type { RepositoryFactory, StorageRepositoryDeps, UnitOfWorkRegistry } from '../adapters/sqlite-unit-of-work.js';

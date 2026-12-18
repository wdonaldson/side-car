// The public surface of `storage` for migration-runner (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { MigrationFailedError, NeedsMigrationError, NewerDatabaseError, RollbackError, listBackups, openStorage, pendingMigrations, readDatabaseVersions, readMigrationHistory, rollbackToBackup } from '../adapters/migration-runner.js';
export type { BackupInfo, MigrationRecord, MigrationReport, OpenedStorage, RollbackOptions, RollbackResult, StorageOptions } from '../adapters/migration-runner.js';

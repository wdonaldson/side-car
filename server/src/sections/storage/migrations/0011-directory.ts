import type { Migration } from '@prdash/contracts';

/**
 * Drops `repo_access` (F01 #445): no code wrote or read it, so the table only claimed a capability that did not exist.
 * Migration 10 stays as shipped (a merged migration is never edited); the directory section's DIRECTORY_SCHEMA is what 10 and 11
 * leave, and a test keeps them equal.
 */
export const DIRECTORY_V11 = `DROP INDEX repo_access_by_repo;
DROP TABLE repo_access;`;

/** Migration 11, of the directory section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 11, section: 'directory', up: DIRECTORY_V11 };

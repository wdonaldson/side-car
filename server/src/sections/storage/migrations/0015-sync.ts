import type { Migration } from '@prdash/contracts';

/** F04 T003: who the platform lists as assigned and the trailer lines of the commits. NULL is not known; an empty JSON list is none. */
export const SYNC_V15 = `ALTER TABLE pull_request ADD COLUMN assignees TEXT;
ALTER TABLE pull_request ADD COLUMN commit_trailers TEXT;`;

/** Migration 15, of the sync section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 15, section: 'sync', up: SYNC_V15 };

import type { Migration } from '@prdash/contracts';

/**
 * What the connector could read of the target branch's rules, and what each policy asks for (F05 T021): kept as JSON beside the PR and its
 * policies, parsed on read, never queried. A row written before this has neither: the merge rules are then "not read yet", never "none".
 */
export const SYNC_V16 = `ALTER TABLE pull_request ADD COLUMN merge_rules TEXT;
ALTER TABLE policy_requirement ADD COLUMN settings TEXT;
`;

/** Migration 16, of the sync section (ADR-0010, ADR-0025: one file per migration; `index.ts` is generated from this folder). */
export const migration: Migration = { version: 16, section: 'sync', up: SYNC_V16 };

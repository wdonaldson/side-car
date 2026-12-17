// The interaction record (F02 T023, AC-F02-7.1): what the user did on a PR beyond posting to the platform. History shows
// a closed PR only if there is at least one interaction, so the features that do these things call the recording port. The
// table and the types are in @prdash/contracts and the storage section; this file is the port the features call and the
// reader History uses. Nothing here imports a database.

import type { Clock, Ids, InteractionRecord, InteractionRecordKind, InteractionStore } from '@prdash/contracts';
import type { LocalInteraction, LocalInteractionSource } from './history.js';

export type { InteractionRecord, InteractionRecordKind, InteractionStore } from '@prdash/contracts';

/** Column names of `pr_interaction`, one per InteractionRecord field in the same order (a test keeps them in step). */
export const PR_INTERACTION_COLUMNS = ['owner_id', 'pr_key', 'id', 'kind', 'at', 'summary'] as const;

/** The table for the storage section's migration (portable SQL, ADR-0010). Owned by `activity`, numbered by the runner. */
export const PR_INTERACTION_SCHEMA = `CREATE TABLE pr_interaction (
  owner_id TEXT NOT NULL,
  pr_key TEXT NOT NULL,
  id TEXT NOT NULL,             -- a ULID
  kind TEXT NOT NULL,           -- viewed-file, commented, replied, approved, voted, requested-changes, merged, closed, abandoned, ai-review, snoozed, pinned, assigned
  at INTEGER NOT NULL,
  summary TEXT NOT NULL,
  PRIMARY KEY (owner_id, pr_key, id)
);
CREATE INDEX pr_interaction_by_pr ON pr_interaction(owner_id, pr_key, at);`;

/** The kinds the history read model reads from this store. The others come from the Activity log (posts, AI runs) until their features record them here too. */
const LOCAL_KINDS: readonly LocalInteraction['kind'][] = ['viewed-file', 'snoozed', 'pinned', 'assigned'];

/** What a feature calls when the user does something on a PR. */
export interface InteractionRecorder {
  record(ownerId: string, prKey: string, kind: InteractionRecordKind, summary?: string): Promise<void>;
}

export function createInteractionRecorder(deps: { store: InteractionStore; clock: Clock; ids: Ids }): InteractionRecorder {
  return {
    record: (ownerId, prKey, kind, summary = '') => deps.store.record({ ownerId, prKey, id: deps.ids.ulid(), kind, at: deps.clock.now(), summary }),
  };
}

/** The reader History uses: the local kinds, read from the store (viewed files, snoozes, pins, assignments). */
export function localInteractionsFrom(store: Pick<InteractionStore, 'list'>): LocalInteractionSource {
  return {
    async list(ownerId, prKey) {
      const rows: InteractionRecord[] = await store.list(ownerId, prKey);
      return rows.filter((r): r is InteractionRecord & { kind: LocalInteraction['kind'] } => (LOCAL_KINDS as readonly string[]).includes(r.kind)).map((r) => ({ kind: r.kind, at: r.at }));
    },
  };
}

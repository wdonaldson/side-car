import { Type, type Static } from '@sinclair/typebox';
import { route } from './route.js';
import { API_PREFIX } from './core.js';

// ---- Sync status and Sync now (F01 US2) ----

/**
 * Where a source's sync stands, as the Synced chip shows it: `synced` (with the time since), `syncing`, `partial` (paused alone,
 * with the time it may try again), `stale` (the last good sync is older than three intervals), `failed` (the last poll could not
 * run, with why), or `never` (no poll has finished yet).
 */
export const SYNC_STATES = ['never', 'syncing', 'synced', 'partial', 'stale', 'failed'] as const;
export type SyncState = (typeof SYNC_STATES)[number];

export const SyncSourceStatus = Type.Object(
  {
    sourceId: Type.String({ minLength: 1 }),
    displayName: Type.String(),
    state: Type.Union(SYNC_STATES.map((k) => Type.Literal(k))),
    /** When a poll last finished well (UTC ms of the app's clock), or null if none has. */
    lastGoodSyncAt: Type.Union([Type.Number(), Type.Null()]),
    /** How old the last good sync is, in ms; null if none. */
    staleAgeMs: Type.Union([Type.Number(), Type.Null()]),
    /** Why the last poll stopped short or failed. A short phrase, never text from a PR and never a credential. */
    reason: Type.Optional(Type.String()),
    /** When a partial source may try again (UTC ms). */
    resumeAt: Type.Optional(Type.Number()),
    /** When the running poll started. */
    startedAt: Type.Optional(Type.Number()),
  },
  { additionalProperties: false },
);
export type SyncSourceStatus = Static<typeof SyncSourceStatus>;

export const SyncStatusResponse = Type.Object({ sources: Type.Array(SyncSourceStatus) }, { additionalProperties: false });
export type SyncStatusResponse = Static<typeof SyncStatusResponse>;

/** `sourceId` omitted means every source. */
export const SyncNowRequest = Type.Object({ sourceId: Type.Optional(Type.String({ minLength: 1 })) }, { additionalProperties: false });
export type SyncNowRequest = Static<typeof SyncNowRequest>;

/** `started`: a poll was queued to run now, past active hours. `joined`: one is already running or queued, and this click joined it. */
export const SyncNowResponse = Type.Object(
  { sources: Type.Array(Type.Object({ sourceId: Type.String(), outcome: Type.Union([Type.Literal('started'), Type.Literal('joined')]) }, { additionalProperties: false })) },
  { additionalProperties: false },
);
export type SyncNowResponse = Static<typeof SyncNowResponse>;

/** The routes of this section (ADR-0025): `api.ts` merges every section's. */
export const syncRoutes = {
  syncStatus: route('GET', `${API_PREFIX}/sync/status`, undefined, SyncStatusResponse),
  syncNow: route('POST', `${API_PREFIX}/sync/now`, SyncNowRequest, SyncNowResponse),
} as const;

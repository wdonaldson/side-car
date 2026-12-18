// The public surface of `storage` for event-log (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { DEFAULT_EVENT_RETENTION_DAYS, MAX_PAYLOAD_STRING, assertPayload, pruneEvents } from '../domain/event-log.js';
export type { EventLogDeps, EventLogStore, NewChangeEvent, PruneEventsDeps } from '../domain/event-log.js';

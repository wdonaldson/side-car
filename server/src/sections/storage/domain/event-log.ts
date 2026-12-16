import type { ChangeEvent, EventLog, Ulid } from '@prdash/contracts';

/**
 * The change-event log (ADR-0011, F01 T005): the `EventLog` port of `change-events.ts` plus what a consumer and housekeeping
 * need and the contract leaves to storage. The log is storage's; the producers (sync, other sections) and the consumers
 * (facts, criteria, ...) are not. It is not the source of current state, only the trigger for recomputing it.
 */
export type NewChangeEvent = Omit<ChangeEvent, 'seq' | 'id' | 'ingestedAt'>;

export interface EventLogStore extends EventLog {
  /** The highest seq ever assigned, 0 for an empty log. It survives pruning: a seq is never reused. */
  lastSeq(): Promise<number>;
  /** Where a consumer stopped: the seq of the last event it handled, 0 if it has not run. Read `readAfter(cursor, n)` next. */
  cursor(consumer: string): Promise<number>;
  /** Moves a cursor forward after its events are handled; a smaller seq is ignored. Throws `RangeError` past the end of the log. */
  advance(consumer: string, seq: number): Promise<void>;
  /** Sets a cursor anywhere from 0 to `lastSeq()`: how a derivation is replayed (derivations recompute, so it is safe). */
  reset(consumer: string, seq: number): Promise<void>;
  /** Deletes events ingested before `ingestedBefore` (epoch ms) and returns how many went. */
  prune(ingestedBefore: number): Promise<number>;
}

export interface EventLogDeps {
  now: () => number;
  ulid: () => Ulid;
}

export const DEFAULT_EVENT_RETENTION_DAYS = 90;
const DAY_MS = 86_400_000;
/** A payload value longer than this is text, not an id or a flag. */
export const MAX_PAYLOAD_STRING = 256;

/** Ids and flags only (data-model.md): a primitive per key, strings short enough to be ids. Never PR text. */
export function assertPayload(event: NewChangeEvent): void {
  const bad = (why: string): never => {
    throw new TypeError(`change event ${event.sourceId}/${event.eventKey}: payload must be ids and flags only (${why})`);
  };
  if (typeof event.payload !== 'object' || event.payload === null || Array.isArray(event.payload)) return bad('not an object');
  for (const [key, v] of Object.entries(event.payload)) {
    if (v === null || typeof v === 'boolean') continue;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) bad(`"${key}" is not a finite number`);
    } else if (typeof v === 'string') {
      if (v.length > MAX_PAYLOAD_STRING) bad(`"${key}" is longer than ${MAX_PAYLOAD_STRING} characters`);
    } else bad(`"${key}" is not a string, number, boolean or null`);
  }
}

export function assertEvent(event: NewChangeEvent): void {
  if (event.sourceId === '' || event.eventKey === '') throw new TypeError('change event needs a sourceId and an eventKey');
  assertPayload(event);
}

export interface PruneEventsDeps {
  log: Pick<EventLogStore, 'prune'>;
  now: () => number;
  /** The `sync.eventRetentionDays` setting, read through the resolver by the caller. */
  retentionDays: () => Promise<number>;
}

/** Removes the events past their age (90 days by default, ADR-0011). A consumer more than that far behind loses events: replay is by recompute, not by log. */
export async function pruneEvents(deps: PruneEventsDeps): Promise<number> {
  const days = await deps.retentionDays();
  if (!Number.isInteger(days) || days < 1) throw new RangeError(`event retention must be a whole number of days, at least 1 (got ${days})`);
  return deps.log.prune(deps.now() - days * DAY_MS);
}

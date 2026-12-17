// Change events. Producer: sync (external) and sections (internal). Log: storage. See ADR-0011.

import type { PrKey, Ulid } from './storage.js';

export const CHANGE_EVENTS_CONTRACT_VERSION = '2.0.0';

export type ExternalEventKind =
  | 'pr.discovered' | 'pr.opened' | 'pr.pushed' | 'pr.updated' | 'pr.reopened' | 'pr.merged' | 'pr.closed' | 'pr.moved'
  | 'comment.added' | 'mention.received' | 'thread.resolved'
  | 'review.requested' | 'reviewer.removed' | 'vote.changed' | 'check.changed' | 'policy.changed';

export type InternalEventKind =
  | 'run.queued' | 'run.started' | 'run.completed' | 'run.failed' | 'run.skipped' | 'run.stale'
  | 'pr.raised' | 'finding.feedback' | 'action.succeeded' | 'action.failed'
  | 'settings.changed' | 'criteria.changed' | 'credential.status.changed'
  | 'sync.cycle.completed' | 'sync.cycle.partial' | 'directory.changed' | 'clock.tick' | 'snooze.woke' | 'worker.paused' | 'worker.resumed';

export interface ChangeEvent {
  seq: number;                 // local ingest order
  id: Ulid;
  sourceId: string;
  eventKey: string;            // platform-derived; same key from a poll or a webhook
  kind: ExternalEventKind | InternalEventKind;
  prKey?: PrKey;
  platformAt?: number;
  ingestedAt: number;
  backfill: boolean;           // true on first sync: never triggers auto-review
  payload: Record<string, string | number | boolean | null>; // ids and flags only
}

/** Where external events come from. Phase 1: the poller. Later: webhooks + reconciliation. */
export interface ChangeSource {
  readonly sourceId: string;
  /** Emits events; the log dedupes on (sourceId, eventKey). */
  poll(signal: AbortSignal): AsyncIterable<Omit<ChangeEvent, 'seq' | 'id' | 'ingestedAt'>>;
}

export interface EventLog {
  append(events: readonly Omit<ChangeEvent, 'seq' | 'id' | 'ingestedAt'>[]): Promise<{ inserted: number; duplicates: number }>;
  readAfter(seq: number, limit: number): Promise<ChangeEvent[]>;
}

/** Consumers process strictly in seq order, at least once; side effects dedupe on their own keys. */
export interface EventConsumer {
  readonly name: string;        // cursor key
  readonly kinds: readonly ChangeEvent['kind'][];
  handle(events: readonly ChangeEvent[], ctx: { dryRun: boolean }): Promise<void>; // dryRun = Simulate replay
}

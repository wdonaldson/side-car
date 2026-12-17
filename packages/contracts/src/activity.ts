// Activity log: what the app did on the user's behalf, and why. Section: activity. See ADR-0017.

import type { Principal, Ulid } from './storage.js';
import type { CorrelationIds } from './logger.js';

export const ACTIVITY_CONTRACT_VERSION = '3.0.0';

export type ActivityKind = 'sync' | 'agent-run' | 'post' | 'settings' | 'criteria' | 'credentials' | 'focus' | 'notify' | 'system';

export type ActivityData =
  | { kind: 'sync'; source: string; durationMs: number; prsChanged: number; events: number; apiCalls: number; rateRemaining: number; partial?: string }
  | { kind: 'agent-run'; runId: string; phase: 'queued' | 'started' | 'finished' | 'skipped' | 'deferred';
      trigger: { ruleIds?: string[]; criterion?: string; manualActionId?: string }; engine: string; model?: string;
      turns?: number; tokens?: number; costMicros?: number | null; costBasis?: string; billing?: string;
      durationMs?: number; raised?: boolean; reason?: string }
  | { kind: 'post'; actionId: string; actionKind: string; surface: string; key?: string; confirmation?: string; platformUrl?: string; result: 'succeeded' | 'failed' }
  | { kind: 'settings'; key: string; scope: string; from: unknown; to: unknown }
  | { kind: 'criteria'; criterionId: string; fromVersion: number; toVersion: number; scope: string }
  | { kind: 'focus'; event: 'snoozed' | 'unsnoozed' | 'hidden' | 'unhidden' | 'away-started' | 'away-ended' | 'routed' | 'follow-up'; prKey?: string; detail: string }
  | { kind: 'credentials'; ref: string; event: 'tested' | 'expiring' | 'failed' | 'unavailable' }
  | { kind: 'notify'; channel: string; what: string; why: string }
  | { kind: 'system'; event: 'paused' | 'resumed' | 'breaker-tripped' | 'upgraded' | 'worker-recovered' | 'canary-failed' | 'quota-trimmed' | 'history-pruned'; detail: string };

export interface ActivityEntry {
  id: Ulid; owner: Principal; at: number; subject?: string;
  summary: string; why?: string; data: ActivityData; correlation: CorrelationIds;
}

/** The only writer. No secrets; no PR text beyond the stored title. */
export interface ActivityRecorder {
  record(who: Principal, data: ActivityData, subject?: string, why?: string): Promise<ActivityEntry>;
}

export interface ActivityQuery {
  list(who: Principal, filter: { kinds?: ActivityKind[]; subject?: string; from?: number; to?: number; limit: number }): Promise<ActivityEntry[]>;
  dailyTotals(who: Principal, day: string): Promise<{ runs: number; costMicros: number; posts: number }>;
}

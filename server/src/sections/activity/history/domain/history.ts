// The History read model (F02 US7, AC-F02-7.1 to 7.3). A closed PR is in History when the user interacted with it
// through the app. The interactions come from the Activity log (posts and AI runs, whose subject is the PR key) and from
// local review state (files viewed, snooze, pin, assign) behind a port. The closed PR's own row, with its final state
// and the snapshot of what the user said and what the AI found, comes from the closed-PR store. Nothing here polls a
// platform, and nothing here writes.

import type { ActivityData, ActivityEntry, ActivityQuery, ActivityRecorder, Clock, Principal } from '@prdash/contracts';
import type { HistoryDetail, HistoryEntry, HistoryInteraction, HistoryQuery } from '@prdash/shared';
import type { ClosedPrRow, ClosedPrStore } from './closed-pr.js';

export const DEFAULT_HISTORY_RETENTION_DAYS = 180;
export const DEFAULT_PAGE = 50;
export const MAX_PAGE = 200;
const DAY_MS = 86_400_000;

/** Something the user did that is not a post: local review state. */
export interface LocalInteraction {
  kind: 'viewed-file' | 'snoozed' | 'pinned' | 'assigned';
  /** UTC ms. */
  at: number;
}

/** A read port over local review state (viewed files, snooze, pin, assign). The review sections implement it. */
export interface LocalInteractionSource {
  list(ownerId: string, prKey: string): Promise<readonly LocalInteraction[]>;
}

export const noLocalInteractions: LocalInteractionSource = { list: () => Promise.resolve([]) };

export interface HistoryDeps {
  closed: ClosedPrStore;
  /** The reader half of the Activity log. */
  activity: Pick<ActivityQuery, 'list'>;
  local: LocalInteractionSource;
  clock: Clock;
  /** How long an entry is kept after the PR closed. Default 180 days (a setting, resolved by the caller). */
  retentionDays?: number;
}

export interface HistoryPage {
  entries: HistoryEntry[];
  total: number;
  repos: string[];
  all: number;
}

export interface History {
  list(who: Principal, filter: HistoryFilter): Promise<HistoryPage>;
  detail(who: Principal, prKey: string): Promise<HistoryDetail | undefined>;
  /** Deletes entries past retention; returns how many went. Run from the worker's housekeeping, never from a request. */
  prune(who: Principal): Promise<number>;
}

/** HistoryQuery with its digit strings read as numbers. */
export interface HistoryFilter {
  outcome?: 'merged' | 'closed';
  source?: 'github' | 'ado';
  repo?: string;
  since?: number;
  until?: number;
  q?: string;
  limit?: number;
  offset?: number;
}

export function filterFromQuery(q: HistoryQuery): HistoryFilter {
  const num = (v: string | undefined): number | undefined => (v === undefined ? undefined : Number(v));
  const out: HistoryFilter = {};
  if (q.outcome !== undefined) out.outcome = q.outcome;
  if (q.source !== undefined) out.source = q.source;
  if (q.repo !== undefined) out.repo = q.repo;
  const since = num(q.since);
  const until = num(q.until);
  const limit = num(q.limit);
  const offset = num(q.offset);
  if (since !== undefined) out.since = since;
  if (until !== undefined) out.until = until;
  if (q.q !== undefined) out.q = q.q;
  if (limit !== undefined) out.limit = limit;
  if (offset !== undefined) out.offset = offset;
  return out;
}

/** merged and completed are one group, closed and abandoned the other (AC-F02-7.2). */
export const outcomeOf = (state: ClosedPrRow['finalState']): 'merged' | 'closed' => (state === 'merged' || state === 'completed' ? 'merged' : 'closed');

type InteractionKind = HistoryInteraction['kind'];

const LABEL: Record<InteractionKind, [one: string, many: string]> = {
  'viewed-file': ['Viewed a file', 'Viewed {n} files'],
  commented: ['Commented', 'Commented {n} times'],
  replied: ['Replied', 'Replied {n} times'],
  approved: ['Approved', 'Approved'],
  'requested-changes': ['Requested changes', 'Requested changes'],
  voted: ['Voted', 'Voted {n} times'],
  merged: ['Merged it', 'Merged it'],
  closed: ['Closed it', 'Closed it'],
  'ran-ai-review': ['Ran an AI review', 'Ran {n} AI reviews'],
  snoozed: ['Snoozed it', 'Snoozed it {n} times'],
  pinned: ['Pinned it', 'Pinned it'],
  assigned: ['Assigned it', 'Assigned it {n} times'],
  acted: ['Took an action', 'Took {n} actions'],
};

const label = (kind: InteractionKind, n: number): string => LABEL[kind][n === 1 ? 0 : 1].replace('{n}', String(n));

/** What a successful post on the platform counts as, by the kind of action and the key the click carried. */
export function postKind(actionKind: string, key?: string): InteractionKind {
  switch (actionKind) {
    case 'comment':
    case 'post-finding':
      return 'commented';
    case 'reply':
    case 'resolve':
    case 'reopen':
      return 'replied';
    case 'vote':
      return key === 'approve' ? 'approved' : key === 'request-changes' ? 'requested-changes' : 'voted';
    case 'merge':
    case 'auto-merge':
      return 'merged';
    case 'close':
      return 'closed';
    case 'assign':
    case 'reviewers':
      return 'assigned';
    default:
      return 'acted';
  }
}

interface Raw {
  kind: InteractionKind;
  at: number;
}

const fromActivity = (e: ActivityEntry): Raw | undefined => {
  const d: ActivityData = e.data;
  if (d.kind === 'post' && d.result === 'succeeded') return { kind: postKind(d.actionKind, d.key), at: e.at };
  if (d.kind === 'agent-run' && d.phase === 'finished') return { kind: 'ran-ai-review', at: e.at };
  return undefined;
};

/** One interaction per kind, with how many there were and when the latest was; newest first. */
export function collapse(raw: readonly Raw[]): HistoryInteraction[] {
  const byKind = new Map<InteractionKind, { n: number; at: number }>();
  for (const r of raw) {
    const prev = byKind.get(r.kind);
    byKind.set(r.kind, { n: (prev?.n ?? 0) + 1, at: Math.max(prev?.at ?? 0, r.at) });
  }
  return [...byKind.entries()].map(([kind, { n, at }]) => ({ kind, at, summary: label(kind, n) })).sort((a, b) => b.at - a.at || a.kind.localeCompare(b.kind));
}

export function createHistory(deps: HistoryDeps): History {
  const retention = (deps.retentionDays ?? DEFAULT_HISTORY_RETENTION_DAYS) * DAY_MS;
  const cutoff = (): number => deps.clock.now() - retention;

  const interactionsOf = async (who: Principal, prKey: string): Promise<HistoryInteraction[]> => {
    const [logged, local] = await Promise.all([
      deps.activity.list(who, { kinds: ['post', 'agent-run'], subject: prKey, limit: 1000 }),
      deps.local.list(who.id, prKey),
    ]);
    const raw: Raw[] = [...logged.map(fromActivity).filter((r): r is Raw => r !== undefined), ...local.map((l) => ({ kind: l.kind, at: l.at }))];
    return collapse(raw);
  };

  const entryOf = (row: ClosedPrRow, interactions: HistoryInteraction[]): HistoryEntry => ({
    prKey: row.prKey,
    source: row.platform,
    repo: row.repo,
    number: row.number,
    title: row.title,
    author: row.author,
    outcome: outcomeOf(row.finalState),
    finalState: row.finalState,
    closedAt: row.closedAt,
    url: row.url,
    interactions,
  });

  /** Every entry of this user that is within retention and has an interaction (AC-F02-7.1: no interaction, no entry). */
  const all = async (who: Principal): Promise<HistoryEntry[]> => {
    const rows = (await deps.closed.list(who.id)).filter((r) => r.closedAt >= cutoff());
    const entries = await Promise.all(rows.map(async (r) => entryOf(r, await interactionsOf(who, r.prKey))));
    return entries.filter((e) => e.interactions.length > 0).sort((a, b) => b.closedAt - a.closedAt || a.prKey.localeCompare(b.prKey));
  };

  return {
    async list(who, f) {
      const everything = await all(who);
      const words = (f.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const matches = everything
        .filter((e) => f.outcome === undefined || e.outcome === f.outcome)
        .filter((e) => f.source === undefined || e.source === f.source)
        .filter((e) => f.repo === undefined || e.repo === f.repo)
        .filter((e) => f.since === undefined || e.closedAt >= f.since)
        .filter((e) => f.until === undefined || e.closedAt < f.until)
        .filter((e) => words.every((w) => e.title.toLowerCase().includes(w)));
      const limit = Math.min(MAX_PAGE, Math.max(1, f.limit ?? DEFAULT_PAGE));
      const offset = Math.max(0, f.offset ?? 0);
      return {
        entries: matches.slice(offset, offset + limit),
        total: matches.length,
        repos: [...new Set(everything.map((e) => e.repo))].sort(),
        all: everything.length,
      };
    },
    async detail(who, prKey) {
      const row = await deps.closed.get(who.id, prKey);
      if (row === undefined || row.closedAt < cutoff()) return undefined;
      const interactions = await interactionsOf(who, prKey);
      if (interactions.length === 0) return undefined;
      const { snapshot } = row;
      return {
        entry: entryOf(row, interactions),
        comments: snapshot.comments.map((c) => ({ ...c })),
        votes: snapshot.votes.map((v) => ({ ...v })),
        ai: snapshot.ai.state === 'skipped' ? { state: 'skipped', reason: snapshot.ai.reason } : { state: snapshot.ai.state },
        findings: snapshot.findings.map((f) => ({ ...f })),
      };
    },
    prune: (who) => deps.closed.prune(who.id, cutoff()),
  };
}

/** The recorder half of the Activity log, for the fixture and tests that write interactions. */
export type InteractionRecorder = ActivityRecorder;

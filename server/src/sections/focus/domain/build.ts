import {
  FOCUS_REASON_IDS, type CriticalItem, type FocusCard, type FocusFollowUp, type FocusReasonEntry, type FocusReasonId, type FocusResponse, type FocusUrgency,
} from '@prdash/shared';
import { byRank } from '../../ranking/index.js';
import type { Candidates, FocusCandidate } from './candidates.js';

/**
 * The Focus read model (F03 T007, plan D2 and D3): a pure function of the candidates, what the criteria engine matched, the system
 * alerts, the user's local state and the clock. Nothing here reads a store, calls the engine or knows a platform, so every rule
 * is a table test with a fixed clock. The list has no table: it is computed on read and after each change event.
 */

/** What the engine and the reason modules decided about one PR (T009 fills it). */
export interface FocusMatch {
  prKey: string;
  /** One block per reason whose view criteria were true, in any order. A PR with none is not in Other. */
  reasons: readonly FocusReasonEntry[];
  /** The urgency criteria that were true. A PR with none is not in Critical. */
  urgency: readonly FocusUrgency[];
  /** Reasons a criterion could not judge because a fact is unknown, and why. `unknown` never matches (FR-021). */
  unknown: readonly { reason: FocusReasonId; because: string }[];
}

/** A problem that is not about a PR, from a `SystemAlertSource` (an expiring credential). */
export interface SystemAlertItem {
  id: string;
  label: string;
  level: FocusUrgency['level'];
  link: string;
}

export interface FocusLocalState {
  /** PRs with a snooze that holds. */
  snoozed: ReadonlySet<string>;
  /** Hides that hold now: `pr:<key>` or `alert:<id>` to when the hour ends. An expired hide is simply not here. */
  hides: ReadonlyMap<string, number>;
  /** Requests that arrived while away, not yet seen: out of everything and out of the counts. */
  awayHeld: ReadonlySet<string>;
  away?: { until: number; backup: { id: string; name: string } };
  slots: { used: number; cap: number };
  followUps: readonly FocusFollowUp[];
  /** `focus.criticalWarnAt`. */
  warnAt: number;
}

const LEVELS = ['now', 'today', 'soon'] as const;
const levelRank = (l: FocusUrgency['level']): number => LEVELS.indexOf(l);
/** Now above Today above Soon: the strongest level an item meets. */
const strongest = (urgency: readonly FocusUrgency[]): FocusUrgency['level'] => [...urgency].sort((a, b) => levelRank(a.level) - levelRank(b.level))[0]?.level ?? 'soon';
const reasonRank = (r: FocusReasonEntry): number => FOCUS_REASON_IDS.indexOf(r.reason);

function toCard(r: FocusCandidate, m: FocusMatch | undefined, hiddenUntil?: number): FocusCard {
  return {
    prKey: r.prKey, source: r.source, org: r.org, repo: r.repo, number: r.number, title: r.title, url: r.url, author: r.author,
    draft: r.draft === true, score: r.score, waitHours: r.waitHours,
    // A fact the queue marks unknown stays unknown here: nothing in this file turns one into a number or a state (FR-021).
    risk: r.risk, conflict: r.conflict, newCommits: r.newCommits, repliesWaiting: r.repliesWaiting, approvalsNeeded: r.approvals.need,
    ai: r.ai,
    reasons: [...(m?.reasons ?? [])].sort((a, b) => reasonRank(a) - reasonRank(b)),
    urgency: [...(m?.urgency ?? [])],
    ...(hiddenUntil === undefined ? {} : { hiddenUntil }),
  };
}

type CriticalRow = { level: FocusUrgency['level']; item: CriticalItem; record?: FocusCandidate; label: string };

/** The list, the counts and the rest of what the Focus screen shows. `ff` filters Other to one reason and changes no count. */
export function buildFocus(candidates: Candidates, matches: readonly FocusMatch[], alerts: readonly SystemAlertItem[], state: FocusLocalState, now: number, ff?: FocusReasonId): FocusResponse {
  const byKey = new Map(matches.map((m) => [m.prKey, m]));
  const held = candidates.open.filter((r) => state.awayHeld.has(r.prKey));
  const live = candidates.open.filter((r) => !state.awayHeld.has(r.prKey));
  const hiddenUntil = (subject: string): number | undefined => {
    const until = state.hides.get(subject);
    return until !== undefined && until > now ? until : undefined;
  };

  // Critical: every PR that meets an urgency criterion (snooze does not hide it), unless its hour of hiding holds; then the alerts.
  const rows: CriticalRow[] = [];
  const inCritical = new Set<string>();
  for (const r of live) {
    const m = byKey.get(r.prKey);
    if (m === undefined || m.urgency.length === 0 || hiddenUntil(`pr:${r.prKey}`) !== undefined) continue;
    const card = toCard(r, m);
    const level = strongest(m.urgency);
    rows.push({ level, record: r, label: r.title, item: { kind: 'pr', ...card, urgency: [...m.urgency] } });
    inCritical.add(r.prKey);
  }
  for (const a of alerts) {
    if (hiddenUntil(`alert:${a.id}`) !== undefined) continue;
    rows.push({ level: a.level, label: a.label, item: { kind: 'system', alertId: a.id, label: a.label, level: a.level, link: a.link } });
  }
  rows.sort(
    (a, b) =>
      levelRank(a.level) - levelRank(b.level) ||
      // Within a level the PRs come first by rank, then the system problems by label.
      Number(a.record === undefined) - Number(b.record === undefined) ||
      (a.record !== undefined && b.record !== undefined ? byRank(a.record, b.record) : a.label.localeCompare(b.label)),
  );
  const critical = rows.map((r) => r.item);

  // Other: a PR with a reason that is not in Critical and is not snoozed. A hidden PR with a reason stays, with its clock.
  const others = live.filter((r) => {
    const m = byKey.get(r.prKey);
    return m !== undefined && m.reasons.length > 0 && !inCritical.has(r.prKey) && !state.snoozed.has(r.prKey);
  });
  const own = (r: FocusCandidate): boolean => r.facts.authoredByMe;
  const ordered = [...others.filter((r) => !own(r)).sort(byRank), ...others.filter(own).sort(byRank)];
  const allOther = ordered.map((r) => toCard(r, byKey.get(r.prKey), hiddenUntil(`pr:${r.prKey}`)));
  const tiles = FOCUS_REASON_IDS.map((reason) => ({ reason, count: allOther.filter((c) => c.reasons.some((e) => e.reason === reason)).length }));
  const other = ff === undefined ? allOther : allOther.filter((c) => c.reasons.some((e) => e.reason === ff));

  const left = new Map<string, { reason: FocusReasonId; because: string; keys: Set<string> }>();
  for (const r of live) {
    for (const u of byKey.get(r.prKey)?.unknown ?? []) {
      const k = `${u.reason}\u0000${u.because}`;
      const row = left.get(k) ?? { reason: u.reason, because: u.because, keys: new Set<string>() };
      row.keys.add(r.prKey);
      left.set(k, row);
    }
  }
  const leftOut = [...left.values()]
    .sort((a, b) => FOCUS_REASON_IDS.indexOf(a.reason) - FOCUS_REASON_IDS.indexOf(b.reason) || a.because.localeCompare(b.because))
    .map((l) => ({ reason: l.reason, count: l.keys.size, because: l.because }));

  const count = critical.length + allOther.length;
  return {
    critical,
    other,
    tiles,
    leftOut,
    hiddenDrafts: candidates.hiddenDrafts,
    count,
    warn: critical.length > state.warnAt,
    ...(ff === undefined ? {} : { ff }),
    slots: { ...state.slots },
    ...(state.away === undefined ? {} : { away: { until: state.away.until, backup: { ...state.away.backup }, held: held.map((r) => toCard(r, byKey.get(r.prKey))) } }),
    followUps: [...state.followUps],
    asOf: now,
  };
}

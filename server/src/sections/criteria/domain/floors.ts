// The safety floors (ADR-0014, F17 T005). Code, not configuration, applied after every criterion of a guarded kind:
//
//     result = user(pr) AND floor(pr)
//
// so a criterion can only narrow what a floor allows. The floors are principles I, II and IV as code:
//   fast-path        AI can only remove a PR from the fast path, never add one (an open AI finding removes it).
//   bulk-prefilter   human-authored, low risk, every file viewed, required checks passing, no open AI findings, and the
//                    content check clean. An unknown among these refuses: a PR is never eligible because a fact is missing
//                    (only the AI facts are allowed to be absent: no AI review is not a finding). The five-per-batch limit is in
//                    F08's action code, since it is a count over a batch, not a property of one PR.
//   risk-tier        AI never sets or lowers a tier.
//   auto-review      a match only queues a run, and a backfill event starts none unless backfill is on.
//   urgency          criteria choose membership, never presentation (listed, nothing to check per PR).
// The approve gate is not a criterion at all, and no `then` can post: both are listed so the editor shows them locked.
// Each floor that decides leaves a trace node, so "why was this PR left out of bulk" is answered by the explainer's own shape.

import type { CriterionKind, FactSnapshot, Tri, Trace } from '@prdash/contracts';

type Facts = Pick<FactSnapshot, 'get'>;
type Check = { text: string; ok: boolean; facts: Record<string, unknown> };

export interface FloorInfo {
  id: string;
  /** The kind it guards; absent for a floor that is not about one kind. */
  kind?: CriterionKind;
  text: string;
}

interface Floor extends FloorInfo {
  check?: (s: Facts, opts: FloorOptions) => Check[];
}

export interface FloorOptions {
  /** The user turned backfill on for auto-review (a setting). Default off. */
  backfillOptIn?: boolean;
}

const is = (s: Facts, id: string, value: unknown): boolean => s.get(id) === value;
const known = (v: unknown): boolean => v !== 'unknown' && v !== undefined;
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** AI findings are the only facts that may be absent: no AI review is no finding, never a reason to refuse. */
const noOpenFindings = (s: Facts): Check => {
  const n = num(s.get('ai.openFindings'));
  return { text: 'no open AI findings', ok: n === undefined || n === 0, facts: { 'ai.openFindings': known(s.get('ai.openFindings')) ? s.get('ai.openFindings') : 'unknown' } };
};

const FLOOR_LIST: readonly Floor[] = [
  {
    id: 'fast-path',
    kind: 'fast-path',
    text: 'AI can only remove a PR from the fast path, never add one. A PR with open AI findings is not on it.',
    check: (s) => [noOpenFindings(s)],
  },
  {
    id: 'bulk-prefilter',
    kind: 'bulk-prefilter',
    text: 'Bulk approve: human-authored, low risk, every file viewed, required checks passing, no open AI findings, a clean content check, and at most 5 at a time. No filter changes this.',
    check: (s) => [
      { text: 'human-authored, so approve agent and bot PRs one at a time', ok: is(s, 'author.type', 'human'), facts: { 'author.type': s.get('author.type') } },
      { text: 'low risk', ok: is(s, 'risk.tier', 'low'), facts: { 'risk.tier': s.get('risk.tier') } },
      { text: 'every file viewed', ok: is(s, 'review.allFilesViewed', true), facts: { 'review.allFilesViewed': s.get('review.allFilesViewed') } },
      { text: 'required checks passing', ok: is(s, 'checks.required', 'passing'), facts: { 'checks.required': s.get('checks.required') } },
      noOpenFindings(s),
      { text: 'no new install scripts', ok: is(s, 'content.newInstallScripts', false), facts: { 'content.newInstallScripts': s.get('content.newInstallScripts') } },
      { text: 'no new dependencies', ok: is(s, 'content.newDependencies', 0), facts: { 'content.newDependencies': s.get('content.newDependencies') } },
      { text: 'no CI or permission change', ok: is(s, 'content.ciConfigChanged', false), facts: { 'content.ciConfigChanged': s.get('content.ciConfigChanged') } },
    ],
  },
  { id: 'risk-tier', kind: 'risk-tier', text: 'AI never sets or lowers the risk tier. A tier comes from path and content rules.' },
  {
    id: 'auto-review',
    kind: 'auto-review',
    text: 'An auto-review rule only queues a run. A backfill event starts none unless backfill is on, and cost caps apply after the match.',
    // Only a known "not a backfill" lets a run start: a missing or unknown `event.backfill` refuses, like every other floor (#604).
    check: (s, o) => [{ text: 'not a backfill event (or backfill is on)', ok: o.backfillOptIn === true || is(s, 'event.backfill', false), facts: { 'event.backfill': known(s.get('event.backfill')) ? s.get('event.backfill') : 'unknown' } }],
  },
  { id: 'urgency', kind: 'urgency', text: 'Criteria choose who is on the Critical list, never how it is shown. The list stays short on purpose.' },
  // Checked when a criterion is saved (an `ai.*` fact in a guarded kind is refused, schema.ts), so it has no kind and no check here;
  // it is listed so the refusal and the editor name it in words.
  { id: 'ai-quarantine', text: 'AI findings never make a PR lower risk or part of a fast path. A criterion of a guarded kind cannot read an ai fact.' },
  { id: 'approve-gate', text: 'Approve is not a criterion. It unlocks only after every changed file is viewed.' },
  { id: 'no-write', text: 'No criterion approves, merges, posts or changes anything on a platform. Criteria only group, rank and notify.' },
];

/** The floors, for the editor to list locked. */
export const floors = (): readonly FloorInfo[] => FLOOR_LIST.map(({ id, kind, text }) => ({ id, text, ...(kind === undefined ? {} : { kind }) }));

const BY_KIND = new Map(FLOOR_LIST.filter((f) => f.kind !== undefined).map((f) => [f.kind as CriterionKind, f]));

/** The kinds a floor guards. */
export const GUARDED_KINDS: readonly CriterionKind[] = [...BY_KIND.keys()];

export interface FloorResult {
  /** `true` when the floor allows the PR, `false` when it refuses. */
  holds: boolean;
  /** Why it refuses, in words, empty when it holds. */
  reasons: string[];
  /** The floor as a trace node, for the explanation. */
  trace: Trace | undefined;
}

export function checkFloor(kind: CriterionKind, s: Facts, opts: FloorOptions = {}): FloorResult {
  const floor = BY_KIND.get(kind);
  if (floor?.check === undefined) return { holds: true, reasons: [], trace: undefined };
  const checks = floor.check(s, opts);
  const failed = checks.filter((c) => !c.ok);
  const holds = failed.length === 0;
  const trace: Trace = {
    node: `floor:${floor.id}`,
    result: holds,
    floor: floor.id,
    facts: Object.assign({}, ...checks.map((c) => c.facts)),
    text: holds ? `Floor: ${floor.text}` : `Left out: ${failed.map((c) => c.text).join('; ')}`,
    children: checks.map((c) => ({ node: `floor:${floor.id}`, result: c.ok, floor: floor.id, facts: c.facts, text: c.ok ? `Needs ${c.text}: yes` : `Needs ${c.text}: no` })),
  };
  return { holds, reasons: failed.map((c) => c.text), trace };
}

/** `user AND floor` for a guarded kind; the user's answer unchanged for any other kind. A floor can only turn an answer false. */
export function applyFloor(kind: CriterionKind, user: Tri, s: Facts, opts: FloorOptions = {}): Tri {
  if (user === false) return false;
  const f = checkFloor(kind, s, opts);
  if (f.holds) return user;
  return false;
}

/** The criterion's explanation with its floor under it, when the kind has one and the floor decided or the answer was reached. */
export function withFloor(kind: CriterionKind, userTrace: Trace, s: Facts, opts: FloorOptions = {}): Trace {
  const f = checkFloor(kind, s, opts);
  if (f.trace === undefined) return userTrace;
  const result = userTrace.result === false ? false : f.holds ? userTrace.result : false;
  return {
    node: userTrace.node,
    result,
    facts: { ...userTrace.facts, ...f.trace.facts },
    text: f.holds ? userTrace.text : `${userTrace.text}. ${f.trace.text}`,
    children: [userTrace, f.trace],
    ...(f.holds ? {} : { floor: f.trace.floor as string }),
  };
}

/** For F08's action code: may this PR be bulk-approved, and if not, why not. The five-per-batch limit stays with the caller. */
export function bulkEligibility(s: Facts): { eligible: boolean; reasons: string[] } {
  const f = checkFloor('bulk-prefilter', s);
  return { eligible: f.holds, reasons: f.reasons };
}

/**
 * PLACEHOLDER for the risk-tier floor (#604). The AI never sets a tier: this returns the tier the path and content rules gave and does
 * not read what the AI suggested. Nothing composes a tier from AI output yet, so there is no per-PR check to run (the `risk-tier` floor
 * has none, and `checkFloor` says so by holding). When a tier is first composed (F02 or F08), that code must call this, and a test over
 * that call site, not this function's own test, is the proof that an AI suggestion cannot change the result.
 */
export const floorTier = <T extends string>(ruleTier: T, ...aiSuggested: readonly string[]): T => {
  void aiSuggested;
  return ruleTier;
};

import type { Check, CheckState, PolicyRequirement, PullRequestDetail, Vote } from '@prdash/contracts';
import { READINESS_CAUSE_TEXT } from '@prdash/shared';

// Merge readiness (F05 T006, AC-F05-1.1): what the platform's own merge box would say about a PR, worked out once, here, from the
// cached PR detail. The queue row, the "Ready to merge" view, Focus and the action column all read this result (plan P1).
//
// Pure: no I/O, no clock, no logger. What the platform did not say is `unknown` with its cause, never met, never zero (the project
// rule). A requirement is a platform requirement: the app adds none of its own, so the accountable human and a linked work item
// are shown but do not gate "ready" unless the platform makes them so (a blocking Azure DevOps work-item policy). Names of checks,
// policies and reviewers are untrusted text: truncated here, rendered as text everywhere, never logged.

export type LineId = 'checks' | 'approvals' | 'threads' | 'conflicts' | 'owner' | 'workItem' | 'draft' | 'upToDate';
export type LineState = 'met' | 'not-met' | 'waiting' | 'unknown';
export type UnknownCause = 'rules-unreadable' | 'rules-not-read' | 'not-computed' | 'not-provided' | 'owner-not-known' | 'not-cached' | 'checks-truncated';

/** The words shown for each cause: one list in `@prdash/shared`, which the checklist reads too. */
export const UNKNOWN_CAUSE_TEXT: Readonly<Record<UnknownCause, string>> = READINESS_CAUSE_TEXT;

export interface ReadinessCheck { name: string; state: CheckState; required: boolean | 'unknown' }
export interface ReadinessReviewer { name: string; kind: 'account' | 'team' | 'group'; state: 'approved' | 'waiting' | 'changes-requested' }

export interface ReadinessLine {
  id: LineId;
  state: LineState;
  /** A platform requirement makes this line count toward "ready". */
  gates: boolean;
  /** Short words built from counts and fixed phrases, never from PR text. */
  text: string;
  cause?: UnknownCause;
  checks?: ReadinessCheck[];
  reviewers?: ReadinessReviewer[];
  counts?: { have: number; need: number | 'unknown' };
  /** On the `threads` line: how many threads are unresolved (those a platform can resolve, as the line counts them). */
  open?: number;
}

export interface Readiness {
  state: 'ready' | 'not-ready' | 'unknown';
  lines: ReadinessLine[];
  /** The gating lines that are not met or still waiting, in order. */
  blockers: LineId[];
  unknownBecause: { line: LineId; cause: UnknownCause }[];
}

export interface ReadinessContext {
  /** The person accountable for an agent PR (F04): a name, `none` when nobody is assigned, or `unknown` (the default, until F04 supplies it). */
  accountableHuman?: string;
}

const NAME_MAX = 120;
const clip = (s: string): string => (s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1)}…` : s);
const isAdo = (d: Pick<PullRequestDetail, 'prKey'>): boolean => d.prKey.startsWith('ado:');
const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

type Rules = { state: 'read' | 'partial' | 'unreadable'; cause: UnknownCause; threadResolutionRequired: boolean | undefined; staleApprovalsDismissed: boolean | undefined; upToDateRequired: boolean | undefined; behind: boolean | undefined; checksComplete: boolean | undefined };

function rulesOf(d: PullRequestDetail): Rules {
  const r = d.mergeRules;
  if (r === undefined) return { state: 'unreadable', cause: 'rules-not-read', threadResolutionRequired: undefined, staleApprovalsDismissed: undefined, upToDateRequired: undefined, behind: undefined, checksComplete: undefined };
  return { state: r.state, cause: 'rules-unreadable', threadResolutionRequired: r.threadResolutionRequired, staleApprovalsDismissed: r.staleApprovalsDismissed, upToDateRequired: r.upToDateRequired, behind: r.behind, checksComplete: r.checksComplete };
}

/** What a requirement that is otherwise met becomes when not every source of rules answered: it may be that a rule we cannot see asks for more. */
const unlessUnread = (rules: Rules): { state: LineState; cause?: UnknownCause } => (rules.state === 'read' ? { state: 'met' } : { state: 'unknown', cause: rules.cause });

// ---- checks

/** The checks on the head the PR is at now; of several runs of one name, the latest. */
function currentChecks(d: PullRequestDetail): Check[] {
  const latestRev = d.revisions.reduce<(typeof d.revisions)[number] | undefined>((a, r) => (a === undefined || r.pushedAt >= a.pushedAt ? r : a), undefined)?.revisionId;
  const onHead = d.checks.filter((c) => latestRev === undefined || c.revisionId === latestRev);
  const byName = new Map<string, Check>();
  for (const c of onHead) {
    const had = byName.get(c.name);
    if (had === undefined || (c.completedAt ?? c.startedAt ?? 0) >= (had.completedAt ?? had.startedAt ?? 0)) byName.set(c.name, c);
  }
  return [...byName.values()];
}

const GOOD: ReadonlySet<CheckState> = new Set(['success', 'neutral', 'skipped']);

function checksLine(d: PullRequestDetail, rules: Rules): ReadinessLine {
  const all = currentChecks(d);
  const flagged = all.filter((c) => c.required);
  const blockingBuilds = d.policies.filter((p) => p.kind === 'build' && p.blocking && p.state !== 'not-applicable');
  const listed: ReadinessCheck[] = [
    ...flagged.map((c): ReadinessCheck => ({ name: clip(c.name), state: c.state, required: true })),
    ...all.filter((c) => !c.required).map((c): ReadinessCheck => ({ name: clip(c.name), state: c.state, required: rules.state === 'read' && rules.checksComplete !== false ? false : 'unknown' })),
  ];
  const failed = flagged.some((c) => c.state === 'failure') || blockingBuilds.some((p) => p.state === 'failing');
  const running = flagged.some((c) => c.state === 'pending') || blockingBuilds.some((p) => p.state === 'pending');
  const passed = flagged.filter((c) => GOOD.has(c.state)).length;
  const base = { id: 'checks' as const, gates: true, checks: listed };
  if (failed) return { ...base, state: 'not-met', text: `${plural(flagged.filter((c) => c.state === 'failure').length || 1, 'required check', 'required checks')} failing` };
  if (running) return { ...base, state: 'waiting', text: flagged.length > 0 ? `${String(passed)} of ${String(flagged.length)} required passed, the rest running` : 'required checks have not reported yet' };
  // Not every check was read (more than the connector reads): a required one may be on a page it did not see, so nothing is met or "none required".
  if (rules.checksComplete === false) return { ...base, state: 'unknown', cause: 'checks-truncated', text: 'not known whether every required check passed' };
  const open = unlessUnread(rules);
  if (open.state === 'unknown') return { ...base, state: 'unknown', cause: open.cause as UnknownCause, text: 'not known which checks are required' };
  return { ...base, state: 'met', text: flagged.length === 0 && blockingBuilds.length === 0 ? 'none required' : `${String(passed)} of ${String(flagged.length)} required passed` };
}

// ---- approvals

export function latestVotes(votes: readonly Vote[]): Vote[] {
  const latest = new Map<string, Vote>();
  for (const v of votes) {
    const had = latest.get(v.reviewerRef);
    if (had === undefined || v.votedAt >= had.votedAt) latest.set(v.reviewerRef, v);
  }
  return [...latest.values()];
}

const BLOCKING_VOTES: ReadonlySet<Vote['value']> = new Set(['changes-requested', 'rejected', 'waiting']);

function approvalsLine(d: PullRequestDetail, rules: Rules): ReadinessLine {
  const policies: PolicyRequirement[] = d.policies.filter((p) => (p.kind === 'min-reviewers' || p.kind === 'required-reviewers') && p.blocking && p.state !== 'not-applicable');
  const minPolicies = policies.filter((p) => p.kind === 'min-reviewers');
  const requiredPolicies = policies.filter((p) => p.kind === 'required-reviewers');
  const numbers = minPolicies.flatMap((p) => (p.approvalsRequired === undefined ? [] : [p.approvalsRequired]));
  const authorCounts = minPolicies.some((p) => p.authorCounts === true);
  const votes = latestVotes(d.votes).filter((v) => authorCounts || v.reviewerRef !== d.author.platformUserId);
  const fresh = votes.filter((v) => v.value === 'approved' && !v.stale).length;
  const staleOnes = votes.filter((v) => v.value === 'approved' && v.stale).length;
  // Approvals on an older commit stand unless the branch dismisses them; when that is not known the count is a range.
  const low = fresh;
  const high = rules.staleApprovalsDismissed === true ? fresh : fresh + staleOnes;
  const certain = rules.staleApprovalsDismissed !== undefined || staleOnes === 0;
  const have = rules.staleApprovalsDismissed === false ? high : low;

  const need: number | 'unknown' = numbers.length > 0 ? Math.max(...numbers) : rules.state === 'read' && minPolicies.length === 0 ? 0 : 'unknown';
  const standingChange = votes.some((v) => BLOCKING_VOTES.has(v.value));
  const requirementExists = (typeof need === 'number' && need > 0) || minPolicies.length > 0;

  const requiredRefs = new Map<string, { name: string; kind: ReadinessReviewer['kind'] }>();
  for (const r of d.reviewers) if (r.required) requiredRefs.set(r.reviewerRef, { name: clip(r.login), kind: r.kind });
  for (const p of requiredPolicies) for (const r of p.requiredReviewers ?? []) if (!requiredRefs.has(r.reviewerRef)) requiredRefs.set(r.reviewerRef, { name: clip(r.login), kind: 'account' });
  const byRef = new Map(votes.map((v) => [v.reviewerRef, v]));
  const reviewers: ReadinessReviewer[] = [...requiredRefs].map(([ref, who]) => {
    const v = byRef.get(ref);
    const state: ReadinessReviewer['state'] = v === undefined ? 'waiting' : v.value === 'approved' ? 'approved' : BLOCKING_VOTES.has(v.value) ? 'changes-requested' : 'waiting';
    return { name: who.name, kind: who.kind, state };
  });
  const requiredMissing = reviewers.filter((r) => r.state !== 'approved').length;
  // A required-reviewers policy the platform evaluated for the PR's paths is the platform's own answer (path filters are its to apply).
  const pathPolicyUnmet = requiredPolicies.some((p) => p.requiredPaths !== undefined && p.state !== 'satisfied');
  // A minimum-reviewers policy with no number we could read: the platform's own evaluation stands.
  const bareUnmet = minPolicies.some((p) => p.approvalsRequired === undefined && p.state !== 'satisfied');

  const counts = { have, need };
  const base = { id: 'approvals' as const, gates: true, counts, ...(reviewers.length > 0 ? { reviewers } : {}) };
  const haveText = typeof need === 'number' ? `${String(have)} of ${String(need)}` : `${String(have)}, how many are needed is not known`;

  const short = typeof need === 'number' && need > 0 && high < need;
  const unmet = short || (requirementExists && standingChange) || requiredMissing > 0 || pathPolicyUnmet || bareUnmet;
  if (unmet) {
    const why = standingChange && requirementExists ? 'changes requested' : requiredMissing > 0 ? `${String(requiredMissing)} required reviewer${requiredMissing === 1 ? '' : 's'} to go` : haveText;
    return { ...base, state: 'not-met', text: why };
  }
  if (typeof need === 'number' && need > 0 && !certain && low < need) return { ...base, state: 'unknown', cause: 'not-provided', text: `${haveText}; whether older approvals still count is not known` };
  const open = unlessUnread(rules);
  if (need === 'unknown' || open.state === 'unknown') return { ...base, state: 'unknown', cause: open.cause ?? rules.cause, text: haveText };
  return { ...base, state: 'met', text: need === 0 ? (reviewers.length > 0 ? 'required reviewers approved' : 'none required') : haveText };
}

// ---- the rest

function threadsLine(d: PullRequestDetail, rules: Rules): ReadinessLine {
  // GitHub can only resolve review threads; an Azure DevOps general thread has a status of its own.
  const open = d.threads.filter((t) => !t.resolved && (isAdo(d) || t.kind === 'review')).length;
  const policy = d.policies.find((p) => p.kind === 'comments-resolved' && p.blocking && p.state !== 'not-applicable');
  const required: boolean | undefined = rules.threadResolutionRequired ?? (policy !== undefined ? true : rules.state === 'read' ? false : undefined);
  if (open === 0) return { id: 'threads', state: 'met', gates: required === true, text: 'none open', open };
  const words = plural(open, 'thread', 'threads') + ' unresolved';
  if (required === undefined) return { id: 'threads', state: 'unknown', gates: false, cause: rules.cause, text: `${words}, whether they block is not known`, open };
  return { id: 'threads', state: 'not-met', gates: required, text: required ? words : `${words}, does not block`, open };
}

function conflictsLine(d: PullRequestDetail): ReadinessLine {
  if (d.mergeable === 'mergeable') return { id: 'conflicts', state: 'met', gates: true, text: 'none' };
  if (d.mergeable === 'conflicting') return { id: 'conflicts', state: 'not-met', gates: true, text: 'conflicts with the target branch' };
  return { id: 'conflicts', state: 'unknown', gates: true, cause: 'not-computed', text: 'not known yet' };
}

function ownerLine(d: PullRequestDetail, ctx: ReadinessContext): ReadinessLine {
  if (d.author.kind === 'person') return { id: 'owner', state: 'met', gates: false, text: clip(d.author.displayName ?? d.author.login) };
  const who = ctx.accountableHuman;
  if (who === undefined || who === 'unknown') return { id: 'owner', state: 'unknown', gates: false, cause: 'owner-not-known', text: 'not known yet' };
  if (who === 'none') return { id: 'owner', state: 'not-met', gates: false, text: 'none: assign one' };
  return { id: 'owner', state: 'met', gates: false, text: clip(who) };
}

function workItemLine(d: PullRequestDetail): ReadinessLine {
  const policy = d.policies.find((p) => p.kind === 'work-item' && p.blocking && p.state !== 'not-applicable');
  const linked = d.workItems.length;
  if (policy !== undefined) {
    return policy.state === 'satisfied'
      ? { id: 'workItem', state: 'met', gates: true, text: `${String(linked)} linked, required by policy` }
      : { id: 'workItem', state: 'not-met', gates: true, text: 'none linked, required by policy' };
  }
  return linked > 0 ? { id: 'workItem', state: 'met', gates: false, text: `${String(linked)} linked` } : { id: 'workItem', state: 'not-met', gates: false, text: 'none linked' };
}

/** The branch must be up to date: whether it is comes from the platform's merge state (`behind`), and is not known when the platform did not say. */
function upToDateLine(rules: Rules): ReadinessLine {
  if (rules.behind === true) return { id: 'upToDate', state: 'not-met', gates: true, text: 'the branch must be up to date and is behind its base' };
  if (rules.behind === false) return { id: 'upToDate', state: 'met', gates: true, text: 'the branch must be up to date and is' };
  return { id: 'upToDate', state: 'unknown', gates: true, cause: 'not-provided', text: 'the branch must be up to date; whether it is is not known' };
}

export function readinessOf(detail: PullRequestDetail, context: ReadinessContext = {}): Readiness {
  const rules = rulesOf(detail);
  const lines: ReadinessLine[] = [
    checksLine(detail, rules),
    approvalsLine(detail, rules),
    threadsLine(detail, rules),
    conflictsLine(detail),
    ownerLine(detail, context),
    workItemLine(detail),
  ];
  if (detail.draft) lines.push({ id: 'draft', state: 'not-met', gates: true, text: 'a draft cannot be merged' });
  if (rules.upToDateRequired === true) lines.push(upToDateLine(rules));

  const gating = lines.filter((l) => l.gates);
  const blockers = gating.filter((l) => l.state === 'not-met' || l.state === 'waiting').map((l) => l.id);
  const state: Readiness['state'] = blockers.length > 0 ? 'not-ready' : gating.some((l) => l.state === 'unknown') ? 'unknown' : 'ready';
  const unknownBecause = lines.flatMap((l) => (l.state === 'unknown' && l.cause !== undefined ? [{ line: l.id, cause: l.cause }] : []));
  return { state, lines, blockers, unknownBecause };
}

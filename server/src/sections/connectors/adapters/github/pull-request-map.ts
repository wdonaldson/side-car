import type { AccountRef, ChangedPath, Check, CheckState, Iteration, PolicyRequirement, Thread, Vote, VoteValue } from '@prdash/contracts';
import { ConnectorFailure } from '../../domain/errors.js';
import type { Requirements } from './requirements.js';

const GHOST: AccountRef = { platformUserId: 'ghost', login: 'ghost', kind: 'person' };

export const at = (iso: string | null | undefined): number | undefined => {
  if (iso === null || iso === undefined) return undefined;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : undefined;
};

export const must = (iso: string, what: string): number => {
  const t = at(iso);
  if (t === undefined) throw new ConnectorFailure('unsupported', `GitHub sent ${what} a time this app does not understand.`);
  return t;
};

export const account = (a: { login: string; node_id: string; type: string } | null): AccountRef =>
  a === null ? GHOST : { platformUserId: a.node_id, login: a.login, kind: a.type === 'Bot' ? 'bot' : 'person' };

export const gqlAccount = (a: { __typename: string; login: string; id?: string | undefined } | null): AccountRef =>
  a === null ? GHOST : { platformUserId: a.id ?? a.login, login: a.login, kind: a.__typename === 'Bot' ? 'bot' : 'person' };

const checkState = (status: string, conclusion: string | null): CheckState => {
  if (status !== 'completed') return 'pending';
  switch (conclusion) {
    case 'success': return 'success';
    case 'neutral': case 'stale': return 'neutral';
    case 'skipped': return 'skipped';
    default: return 'failure'; // failure, timed_out, cancelled, action_required, startup_failure: none of them let a PR merge
  }
};

const statusState = (state: string): CheckState => (state === 'success' ? 'success' : state === 'pending' ? 'pending' : 'failure');

const VOTES: Record<string, VoteValue> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes-requested', COMMENTED: 'commented', DISMISSED: 'none' };

export const fileStatus = (s: string): ChangedPath['status'] => (s === 'added' || s === 'removed' || s === 'renamed' || s === 'copied' ? s : 'modified');

export type Run = { name: string; status: string; conclusion: string | null; html_url?: string | null | undefined; details_url?: string | null | undefined; started_at?: string | null | undefined; completed_at?: string | null | undefined };

export function mapChecks(runs: readonly Run[], statuses: readonly { context: string; state: string; target_url?: string | null | undefined; created_at: string }[], required: ReadonlySet<string>, head: string): Check[] {
  const byName = new Map<string, Check & { at: number }>();
  const put = (c: Check & { at: number }): void => {
    const held = byName.get(c.name);
    if (held === undefined || c.at >= held.at) byName.set(c.name, c);
  };
  for (const r of runs) {
    const started = at(r.started_at);
    const completed = at(r.completed_at);
    const url = r.html_url ?? r.details_url ?? undefined;
    put({
      name: r.name, state: checkState(r.status, r.conclusion), required: required.has(r.name), revisionId: head,
      ...(url === undefined || url === null ? {} : { url }), ...(started === undefined ? {} : { startedAt: started }), ...(completed === undefined ? {} : { completedAt: completed }),
      at: completed ?? started ?? 0,
    });
  }
  // A commit status is a check too; a run of the same name wins (the newer API).
  for (const s of statuses) {
    if (runs.some((r) => r.name === s.context)) continue;
    const created = at(s.created_at);
    put({
      name: s.context, state: statusState(s.state), required: required.has(s.context), revisionId: head,
      ...(s.target_url === undefined || s.target_url === null ? {} : { url: s.target_url }), ...(created === undefined ? {} : { startedAt: created, completedAt: created }),
      at: created ?? 0,
    });
  }
  return [...byName.values()].map((c): Check => ({ name: c.name, state: c.state, required: c.required, revisionId: c.revisionId, ...(c.url === undefined ? {} : { url: c.url }), ...(c.startedAt === undefined ? {} : { startedAt: c.startedAt }), ...(c.completedAt === undefined ? {} : { completedAt: c.completedAt }) }));
}

/** The vote each reviewer stands on: a later approval or change request replaces an earlier one; a plain comment never takes an approval away. */
export function mapVotes(reviews: readonly { user: { login: string; node_id: string; type: string } | null; state: string; submitted_at?: string | null | undefined; commit_id?: string | null | undefined }[], head: string): Vote[] {
  const latest = new Map<string, { vote: Vote; decisive: boolean }>();
  const sorted = reviews.filter((r) => r.user !== null && r.state in VOTES).sort((a, b) => (at(a.submitted_at) ?? 0) - (at(b.submitted_at) ?? 0));
  for (const r of sorted) {
    const user = r.user as { login: string; node_id: string };
    const value = VOTES[r.state] as VoteValue;
    const decisive = value !== 'commented';
    const held = latest.get(user.node_id);
    if (held?.decisive === true && !decisive) continue;
    const revisionId = r.commit_id ?? undefined;
    latest.set(user.node_id, {
      decisive,
      vote: { reviewerRef: user.node_id, value, platformValue: r.state, votedAt: at(r.submitted_at) ?? 0, ...(revisionId === undefined ? {} : { revisionId }), stale: revisionId !== undefined && revisionId !== head },
    });
  }
  return [...latest.values()].map((x) => x.vote);
}

export function mapPolicies(req: Requirements, checks: readonly Check[], votes: readonly Vote[], threads: readonly Thread[]): PolicyRequirement[] {
  const out: PolicyRequirement[] = [];
  if (req.checks.size > 0) {
    const named = [...req.checks].map((n) => checks.find((c) => c.name === n));
    const state = named.some((c) => c?.state === 'failure') ? 'failing' : named.every((c) => c !== undefined && (c.state === 'success' || c.state === 'neutral' || c.state === 'skipped')) ? 'satisfied' : 'pending';
    out.push({ name: 'Required status checks', kind: 'build', state, blocking: true });
  }
  if (req.approvals > 0) {
    const approved = votes.filter((v) => v.value === 'approved').length;
    const state = approved >= req.approvals ? 'satisfied' : votes.some((v) => v.value === 'changes-requested') ? 'failing' : 'pending';
    out.push({
      name: `${req.approvals} approving review${req.approvals === 1 ? '' : 's'}`, kind: 'min-reviewers', state, blocking: true,
      approvalsRequired: req.approvals, ...(req.codeOwners ? { codeOwnerReview: true } : {}),
    });
  }
  if (req.threadResolution) {
    const open = threads.some((t) => t.kind === 'review' && !t.resolved);
    out.push({ name: 'Conversations resolved', kind: 'comments-resolved', state: open ? 'pending' : 'satisfied', blocking: true });
  }
  return out;
}

/**
 * Every head GitHub names for the branch: each force push, then the current head. GitHub lists no push times, so a head no
 * force push names gets the later of the PR's creation and the last force push: a lower bound, never a made-up exact time.
 */
export function mapRevisions(head: string, createdAt: number, pushes: readonly { sha: string; at: number }[]): Iteration[] {
  const out: Iteration[] = pushes.map((p) => ({ revisionId: p.sha, kind: 'head-sha', sha: p.sha, pushedAt: p.at, forcePush: true }));
  if (!out.some((r) => r.sha === head)) out.push({ revisionId: head, kind: 'head-sha', sha: head, pushedAt: Math.max(createdAt, ...pushes.map((p) => p.at)), forcePush: false });
  return out;
}

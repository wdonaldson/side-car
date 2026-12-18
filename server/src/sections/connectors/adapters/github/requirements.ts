import type { MergeRules, MergeRulesCause } from '@prdash/contracts';
import type { Static } from '@sinclair/typebox';
import { ConnectorFailure } from '../../domain/errors.js';
import { TRAILER_MEMORY_MAX, extractTrailers, type TrailerMemory } from '../../domain/trailers.js';
import type { GithubClient } from './client.js';
import { CommitList, GqlMergeState, GqlPrDetail, ProtectionResponse, RuleList, parseResponse } from './schema.js';
import { PR_MERGE_STATE_QUERY } from './queries.js';
import { PER_PAGE, optional } from './reads.js';

export interface Requirements {
  checks: Set<string>;
  approvals: number;
  threadResolution: boolean;
  codeOwners: boolean;
  /** A push dismisses earlier approvals. True when any source that answered says so. */
  staleDismissed: boolean;
  /** The branch must be up to date before merging (strict required checks). */
  upToDate: boolean;
  /** Classic branch protection: read, `none` (GitHub says the branch is not protected) or `denied` (the token may not read it). */
  protection: 'read' | 'none' | 'denied';
  /** Rulesets: read, or `denied`. */
  rules: 'read' | 'denied';
  /** Why a source could not be read, in the connectors' own codes. */
  denied?: MergeRulesCause;
}

/**
 * Branch protection (a repo admin sees it) and rulesets (anyone who can read the repo): either, both, or neither. A source the token may not read
 * is recorded as such, not read as "nothing required": the caller says `partial` or `unreadable`, never a PR with no rules.
 */
export async function readRequirements(client: GithubClient, owner: string, repo: string, base: string): Promise<Requirements> {
  const what = `the merge requirements of ${owner}/${repo}`;
  const branch = base.split('/').map(encodeURIComponent).join('/');
  const req: Requirements = { checks: new Set(), approvals: 0, threadResolution: false, codeOwners: false, staleDismissed: false, upToDate: false, protection: 'read', rules: 'read' };
  const deny = (e: unknown): MergeRulesCause | undefined => (e instanceof ConnectorFailure && (e.code === 'no-access' || e.code === 'not-found') ? e.code : undefined);
  let protection: Static<typeof ProtectionResponse> | undefined;
  try {
    protection = parseResponse(ProtectionResponse, what, await (await client.get(`/repos/${owner}/${repo}/branches/${branch}/protection`, { what })).json());
  } catch (e) {
    const cause = deny(e);
    if (cause === undefined) throw e;
    // 404 is GitHub's "branch not protected"; 403 is a token that may not read protection.
    req.protection = cause === 'not-found' ? 'none' : 'denied';
    if (cause === 'no-access') req.denied = cause;
  }
  if (protection !== undefined) {
    for (const c of protection.required_status_checks?.contexts ?? []) req.checks.add(c);
    for (const c of protection.required_status_checks?.checks ?? []) req.checks.add(c.context);
    req.approvals = Math.max(req.approvals, protection.required_pull_request_reviews?.required_approving_review_count ?? 0);
    req.threadResolution ||= protection.required_conversation_resolution?.enabled === true;
    req.codeOwners ||= protection.required_pull_request_reviews?.require_code_owner_reviews === true;
    req.staleDismissed ||= protection.required_pull_request_reviews?.dismiss_stale_reviews === true;
    req.upToDate ||= protection.required_status_checks?.strict === true;
  }
  let rules: Static<typeof RuleList> = [];
  try {
    rules = parseResponse(RuleList, what, await (await client.get(`/repos/${owner}/${repo}/rules/branches/${branch}`, { what })).json());
  } catch (e) {
    const cause = deny(e);
    if (cause === undefined) throw e;
    req.rules = 'denied';
    req.denied ??= cause;
  }
  for (const rule of rules) {
    const p = rule.parameters ?? {};
    if (rule.type === 'required_status_checks') {
      if (Array.isArray(p['required_status_checks'])) {
        for (const c of p['required_status_checks']) if (typeof c === 'object' && c !== null && typeof (c as { context?: unknown }).context === 'string') req.checks.add((c as { context: string }).context);
      }
      req.upToDate ||= p['strict_required_status_checks_policy'] === true;
    }
    if (rule.type === 'pull_request') {
      if (typeof p['required_approving_review_count'] === 'number') req.approvals = Math.max(req.approvals, p['required_approving_review_count']);
      req.threadResolution ||= p['required_review_thread_resolution'] === true;
      req.codeOwners ||= p['require_code_owner_review'] === true;
      req.staleDismissed ||= p['dismiss_stale_reviews_on_push'] === true;
    }
  }
  return req;
}

/** What GitHub's own merge state says about whether the rules the REST reads gave are all of them. */
const ALL_MET = new Set(['CLEAN', 'UNSTABLE', 'HAS_HOOKS']);

/**
 * What was read of the rules for the PR's branch, for the readiness checklist. A source that could not be read is `partial` or `unreadable`, never
 * "nothing required". Two corrections come from GitHub's merge state, the only account of the rules a non-admin token has:
 *  - rules not fully read, but GitHub says every requirement is met (clean): nothing unseen is missing, so the rules are `read`;
 *  - the branch "not protected" (a 404, which GitHub also answers a token that may not read protection) while GitHub says the PR is blocked:
 *    the blocker may be a protection that was not seen, so the rules are `partial`.
 * A setting no source gave (stale approvals, up to date, threads) is left out: absent means not known, never false.
 */
export function mergeRulesOf(req: Requirements, merge: MergeState | undefined, head: string): MergeRules {
  const known = merge !== undefined && merge.headSha === head ? merge : undefined;
  const clean = known !== undefined && ALL_MET.has(known.mergeStateStatus);
  const protection = req.protection === 'none' && known?.mergeStateStatus === 'BLOCKED' ? 'denied' : req.protection;
  const unread = (protection === 'denied' ? 1 : 0) + (req.rules === 'denied' ? 1 : 0);
  // BEHIND is only ever said of a branch that must be up to date, so it also tells a hidden protection's setting.
  const behind = known?.mergeStateStatus === 'BEHIND';
  const upToDate = behind ? { upToDateRequired: true as const } : {};
  // Every source answered: a setting none of them turned on is off. Otherwise only what a source turned on is known.
  // The checks beyond the pages read are unseen: a required one may be among them, so the answer says the read was cut.
  const cut = known !== undefined && !known.complete ? { checksComplete: false as const } : {};
  if (unread === 0) return { state: 'read', ...settings(req, true), ...upToDate, ...behindOf(known, req), ...cut };
  if (clean) return { state: 'read', ...settings(req, false), ...behindOf(known, req), ...cut };
  return { state: unread === 2 ? 'unreadable' : 'partial', cause: req.denied ?? 'not-found', ...settings(req, false), ...upToDate, ...behindOf(known, req), ...cut };
}

/** Is the head behind its base: GitHub says BEHIND when it is; with the branch required up to date, a clean state says it is not. Otherwise not known. */
function behindOf(known: MergeState | undefined, req: Requirements): { behind?: boolean } {
  if (known === undefined) return {};
  if (known.mergeStateStatus === 'BEHIND') return { behind: true };
  return req.upToDate && ALL_MET.has(known.mergeStateStatus) ? { behind: false } : {};
}

/** The settings the sources that answered give; `all`: every source answered, so a setting none of them turned on is off. */
function settings(req: Requirements, all: boolean): Pick<MergeRules, 'staleApprovalsDismissed' | 'upToDateRequired' | 'threadResolutionRequired'> {
  const flag = (on: boolean): boolean | undefined => (on ? true : all ? false : undefined);
  const stale = flag(req.staleDismissed);
  const upToDate = flag(req.upToDate);
  const threads = flag(req.threadResolution);
  return { ...(stale === undefined ? {} : { staleApprovalsDismissed: stale }), ...(upToDate === undefined ? {} : { upToDateRequired: upToDate }), ...(threads === undefined ? {} : { threadResolutionRequired: threads }) };
}

/** The commits are not read below this share of the allowance: the PR read goes on without them. */
const COMMITS_RESERVE = 0.1;

/**
 * The trailer lines of a PR's commits (F04): the first 100 commits, one request, read again only when the head moved (the memory is the
 * connector's own, so a restart reads once more) and only while the rate allowance is above its reserve. `undefined` is not read:
 * the reserve, a token that cannot see the commits, or more than 100 commits and none of the first 100 carries a trailer, since the rest
 * might. A PR that does carry trailers in the first 100 reports them, since what was found is true whatever follows.
 */
export async function readTrailers(client: GithubClient, base: string, number: number, head: string, what: string, memory: TrailerMemory | undefined): Promise<string[] | undefined> {
  const key = `${base}#${number}`;
  const known = memory?.get(key);
  if (known !== undefined && known.sha === head) return known.lines;
  const budget = client.budget();
  if (budget.limit !== undefined && budget.limit > 0 && budget.remaining / budget.limit < COMMITS_RESERVE) return undefined;
  const lines = await optional(async (): Promise<string[] | undefined> => {
    const res = await client.get(`${base}/pulls/${number}/commits?per_page=${PER_PAGE}`, { what: `the commits of ${what}` });
    const commits = parseResponse(CommitList, `the commits of ${what}`, await res.json());
    const found = extractTrailers(commits.map((c) => c.commit.message));
    const more = /rel="next"/.test(res.headers.get('link') ?? '');
    return found.length === 0 && more ? undefined : found;
  }, undefined);
  if (memory !== undefined) {
    if (memory.size >= TRAILER_MEMORY_MAX) memory.delete(memory.keys().next().value as string);
    memory.set(key, { sha: head, lines });
  }
  return lines;
}

export interface MergeState {
  /** GitHub's decision on the reviews: absent when the branch does not require a review. */
  reviewDecision: string | null;
  mergeStateStatus: string;
  autoMerge: boolean;
  /** The head commit the answer is about. */
  headSha: string;
  /** Each check or status that has reported on the head commit, by name: is it required for this PR. */
  required: Map<string, boolean>;
  /** Every reported check was read (not cut off by paging). */
  complete: boolean;
  /** No check has reported on the head commit: GitHub gives no rollup (not "the rules are not known"). */
  noChecks: boolean;
}

const MAX_CHECK_PAGES = 5;

type RollupNodes = { __typename: string; name?: string | undefined; context?: string | undefined; isRequired: boolean }[];

/** The merge state from the first page of the detail query, with the rest of the checks when the head commit has more than a hundred. */
export async function mergeStateOf(
  client: GithubClient, owner: string, name: string, number: number, what: string, log: { warn(msg: string, f?: Record<string, unknown>): void },
  pr: NonNullable<NonNullable<Static<typeof GqlPrDetail>['repository']>['pullRequest']>,
): Promise<MergeState | undefined> {
  if (pr.mergeStateStatus === undefined || pr.commits === undefined) return undefined;
  const commit = pr.commits.nodes[0]?.commit;
  if (commit === undefined) return undefined;
  const required = new Map<string, boolean>();
  const take = (nodes: RollupNodes): void => {
    for (const n of nodes) {
      const key = n.__typename === 'StatusContext' ? n.context : n.name;
      if (key !== undefined) required.set(key, n.isRequired);
    }
  };
  let rollup = commit.statusCheckRollup;
  take(rollup?.contexts.nodes ?? []);
  let more = rollup?.contexts.pageInfo.hasNextPage === true;
  let after = rollup?.contexts.pageInfo.endCursor ?? null;
  for (let page = 1; more && page < MAX_CHECK_PAGES; page++) {
    const data = await client.graphql(PR_MERGE_STATE_QUERY, { owner, name, number, checksAfter: after }, { what });
    const next = parseResponse(GqlMergeState, `the checks of ${what}`, data).repository?.pullRequest?.commits.nodes[0]?.commit;
    if (next === undefined || next.oid !== commit.oid) break;
    rollup = next.statusCheckRollup;
    take(rollup?.contexts.nodes ?? []);
    more = rollup?.contexts.pageInfo.hasNextPage === true;
    after = rollup?.contexts.pageInfo.endCursor ?? null;
  }
  if (more) log.warn('github.checks.truncated', { pages: MAX_CHECK_PAGES });
  return {
    reviewDecision: pr.reviewDecision ?? null, mergeStateStatus: pr.mergeStateStatus, autoMerge: pr.autoMergeRequest !== null && pr.autoMergeRequest !== undefined,
    headSha: commit.oid, required, complete: !more, noChecks: commit.statusCheckRollup === null,
  };
}

/**
 * The requirements REST read, corrected by the platform's own flags. A check GitHub says is required for this PR is, whatever the protection
 * read could see; one it says is not, is not. A required check that has not reported has no flag: only the protection or ruleset names it.
 */
export function withFlags(req: Requirements, merge: MergeState | undefined, head: string): Requirements {
  if (merge === undefined || merge.headSha !== head) return req;
  const checks = new Set([...req.checks].filter((n) => merge.required.get(n) !== false));
  for (const [n, isRequired] of merge.required) if (isRequired) checks.add(n);
  return { ...req, checks };
}

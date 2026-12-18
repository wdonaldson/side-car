// The bridge from a queue record to the catalogue facts the built-in views read (F17 T015, plan D6). It is declared
// scaffolding owned by `ranking`: the queue's data is a row plus a few review facts, and the engine reads catalogue facts, so
// this maps one to the other. Each fact it fills is retired as the section that owns it ships a real provider (sync, `facts`,
// `directory`, `metrics`, `conversations`); the parity test over the fixture keeps membership fixed while that happens.
//
// A fact is `unknown` exactly where the queue's own rule could not judge the PR (F02 plan D5a): an unknown is never guessed in or
// out, and the view's hint says how many PRs it left out.

import type { FactDefinition, FactProvider, Principal, PrKey } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import type { QueueItem } from '@prdash/shared';
import { checkContent } from '../../facts/index.js';
import { waitingOnMe, type ViewRecord } from '../domain/views.js';

type Value = boolean | number | string | readonly Record<string, unknown>[];
const UNKNOWN = 'unknown' as const;

/** Changed lines; `undefined` when the platform gives none (Azure DevOps), which is not 0. */
const linesOf = (r: QueueItem): number | undefined => (r.size.added === UNKNOWN || r.size.deleted === UNKNOWN ? undefined : r.size.added + r.size.deleted);

/** `true` when the rule matches, `unknown` when it could not judge, else `false`. */
const tri = (matches: boolean, unjudged: boolean): boolean | typeof UNKNOWN => (matches ? true : unjudged ? UNKNOWN : false);

const CHECKS = { pass: 'passing', fail: 'failing', running: 'pending', none: 'none', unknown: UNKNOWN } as const;

/** Who is accountable for the PR as the views read it: the person directing an agent, nobody (`''`) for an agent with none, unknown where the type or the owner is not known. */
function accountableHumanOf(a: QueueItem['author']): string {
  if (a.kind === 'unknown') return UNKNOWN;
  if (a.kind !== 'agent') return '';
  return a.ownerUnknown === true ? UNKNOWN : (a.directedBy ?? '');
}

/** The facts the built-in views, and the fast-path criterion they read `fastPath.eligible` from, read for one record. */
export function queueFacts(r: ViewRecord): ReadonlyMap<string, Value | typeof UNKNOWN> {
  const lines = linesOf(r);
  const need = r.approvals.need;
  // The platform's own answer, worked out once on the server (F05): ready, not ready, or not known. A row with no readiness (the sample queue) keeps the old rule.
  const ready: boolean | typeof UNKNOWN =
    r.readiness !== undefined
      ? r.draft === true ? false : r.readiness.state === 'unknown' ? UNKNOWN : r.readiness.state === 'ready'
      : tri(r.draft !== true && r.checks === 'pass' && need !== UNKNOWN && r.approvals.have >= need && r.openThreads === 0 && r.conflict === false, r.draft !== true && r.checks === 'pass' && (need === UNKNOWN || r.conflict === UNKNOWN));
  return new Map<string, Value | typeof UNKNOWN>([
    ['platform', r.source],
    // "Waiting on me" is requested of me or my team and not answered since the last push or request: the one fact carries all of it until sync gives the response times.
    ['reviewers.viewerRequested', waitingOnMe(r.facts)],
    ['reviewers.teamRequested', r.facts.requestedTeam],
    ['ai.raised', tri(r.ai.state === 'findings' && r.ai.raised, r.ai.state === 'not-run')],
    ['threads.waitingOnViewer', r.repliesWaiting],
    ['mentions.unansweredOfViewer', r.facts.mentionsMe ? 1 : 0],
    ['author.isViewer', r.facts.authoredByMe],
    ['author.type', r.author.kind === 'unknown' ? UNKNOWN : r.author.kind],
    ['author.accountableHuman', accountableHumanOf(r.author)],
    ['threads.unresolved', r.openThreads],
    ['readiness.conflict', r.conflict],
    ['checks.required', CHECKS[r.checks]],
    ['wait.vsTeamP75', r.p75Hours > 0 ? r.waitHours / r.p75Hours : r.waitHours > 0 ? Number.MAX_SAFE_INTEGER : 0],
    ['size.overBudget', lines === undefined ? UNKNOWN : lines > r.size.budget],
    ['readiness.ready', ready],
    ['isDraft', r.draft === true],
    ['size.linesChanged', lines ?? UNKNOWN],
    ['files', r.files === undefined ? UNKNOWN : r.files.map((f) => ({ 'file.kind': f.kind, 'file.path': f.path }))],
    ...contentFacts(r),
  ]);
}

/**
 * The `content.*` facts the paths alone decide, which is what the risk tiers read of them: the content check run with no blob read. It
 * says false for a PR that changes no manifest or CI configuration, and unknown for one that does (its blobs are not read for a list
 * of PRs), so a tier that needs the blobs is unknown rather than guessed. A record with no file list gives unknown for both.
 */
function contentFacts(r: ViewRecord): [string, Value | typeof UNKNOWN][] {
  if (r.files === undefined) return [['content.ciConfigChanged', UNKNOWN], ['content.newInstallScripts', UNKNOWN]];
  // Worked out once for a PR's file list (the cache queue keeps the list between reads), not on every read of the queue.
  let kept = CONTENT.get(r.files);
  if (kept === undefined) {
    const c = checkContent(r.files.map((f) => ({ path: f.path, status: f.status, revisionId: '' })), { prKey: r.prKey as never, headSha: '', complete: false, files: [] });
    kept = [['content.ciConfigChanged', c.ciConfigChanged], ['content.newInstallScripts', c.newInstallScripts]];
    CONTENT.set(r.files, kept);
  }
  return kept;
}
const CONTENT = new WeakMap<readonly object[], [string, Value | typeof UNKNOWN][]>();

/**
 * The facts the queue's list still reads from its row but that `facts.readiness` provides (F05 T007): the row's values are derived from the
 * same `readinessOf`, so they agree. They left the bridge's declaration so that one provider claims each id; the list needs no round trip for them.
 */
export const READINESS_ROW_FACTS = ['readiness.conflict', 'checks.required', 'readiness.ready'] as const;

/** The ids the bridge fills, for the provider's declaration and the test that ties each to the catalogue. */
export const BRIDGE_FACTS = [
  'platform', 'reviewers.viewerRequested', 'reviewers.teamRequested', 'ai.raised', 'threads.waitingOnViewer', 'mentions.unansweredOfViewer',
  'author.isViewer', 'author.type', 'author.accountableHuman', 'threads.unresolved', 'wait.vsTeamP75',
  'size.overBudget', 'isDraft', 'size.linesChanged', 'files', 'content.ciConfigChanged', 'content.newInstallScripts',
] as const;

/**
 * The same facts as a `FactProvider`, over whatever the queue holds now (`lookup`). A provider fills the engine's own snapshots
 * (the explainer, previews); the queue's list reads `queueFacts` directly, once per PR, without the async round trip.
 */
export function createQueueFactProvider(deps: { facts: readonly FactDefinition[]; lookup: (pr: PrKey, who: Principal) => ViewRecord | undefined }): FactProvider {
  const wanted = new Set<string>(BRIDGE_FACTS);
  return {
    id: 'ranking.queue-bridge',
    contract: 'fact-provider',
    contractVersion: EXTENSION_CONTRACT_VERSION,
    facts: deps.facts.filter((f) => wanted.has(f.id)),
    provide: (pr, who, into) => {
      const record = deps.lookup(pr, who);
      if (record !== undefined) for (const [id, v] of queueFacts(record)) if (wanted.has(id)) into.set(id, v);
      return Promise.resolve();
    },
  } as FactProvider;
}

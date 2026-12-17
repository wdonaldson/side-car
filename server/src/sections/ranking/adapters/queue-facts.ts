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
import { FAST_PATH_MAX_LINES, waitingOnMe, type ViewRecord } from '../domain/views.js';

type Value = boolean | number | string;
const UNKNOWN = 'unknown' as const;

/** Changed lines; `undefined` when the platform gives none (Azure DevOps), which is not 0. */
const linesOf = (r: QueueItem): number | undefined => (r.size.added === UNKNOWN || r.size.deleted === UNKNOWN ? undefined : r.size.added + r.size.deleted);

/** `true` when the rule matches, `unknown` when it could not judge, else `false`. */
const tri = (matches: boolean, unjudged: boolean): boolean | typeof UNKNOWN => (matches ? true : unjudged ? UNKNOWN : false);

const CHECKS = { pass: 'passing', fail: 'failing', running: 'pending', none: 'none' } as const;

/** The facts the 14 built-in views read, for one record. */
export function queueFacts(r: ViewRecord): ReadonlyMap<string, Value | typeof UNKNOWN> {
  const lines = linesOf(r);
  const need = r.approvals.need;
  const agent = r.author.kind === 'agent';
  const ready = r.draft !== true && r.checks === 'pass' && need !== UNKNOWN && r.approvals.have >= need && r.openThreads === 0 && r.conflict === false;
  const fast = r.draft !== true && r.risk === 'low' && r.checks === 'pass' && r.conflict === false && (lines ?? Number.POSITIVE_INFINITY) < FAST_PATH_MAX_LINES;
  return new Map<string, Value | typeof UNKNOWN>([
    ['platform', r.source],
    // "Waiting on me" is requested of me or my team and not answered since the last push or request: the one fact carries all of it until sync gives the response times.
    ['reviewers.viewerRequested', waitingOnMe(r.facts)],
    ['reviewers.teamRequested', r.facts.requestedTeam],
    ['ai.raised', tri(r.ai.state === 'findings' && r.ai.raised, r.ai.state === 'not-run')],
    ['threads.waitingOnViewer', r.repliesWaiting],
    ['mentions.unansweredOfViewer', r.facts.mentionsMe ? 1 : 0],
    ['author.isViewer', r.facts.authoredByMe],
    ['author.type', agent ? 'agent' : 'human'],
    ['author.accountableHuman', r.author.kind === 'agent' ? (r.author.ownerUnknown === true ? UNKNOWN : (r.author.directedBy ?? '')) : ''],
    ['threads.unresolved', r.openThreads],
    ['readiness.conflict', r.conflict],
    ['checks.required', CHECKS[r.checks]],
    ['wait.vsTeamP75', r.p75Hours > 0 ? r.waitHours / r.p75Hours : r.waitHours > 0 ? Number.MAX_SAFE_INTEGER : 0],
    ['size.overBudget', lines === undefined ? UNKNOWN : lines > r.size.budget],
    ['readiness.ready', tri(ready, r.draft !== true && r.checks === 'pass' && (need === UNKNOWN || r.conflict === UNKNOWN))],
    ['fastPath.eligible', tri(fast, r.draft !== true && (r.risk === UNKNOWN || r.conflict === UNKNOWN || lines === undefined))],
  ]);
}

/** The ids the bridge fills, for the provider's declaration and the test that ties each to the catalogue. */
export const BRIDGE_FACTS = [
  'platform', 'reviewers.viewerRequested', 'reviewers.teamRequested', 'ai.raised', 'threads.waitingOnViewer', 'mentions.unansweredOfViewer',
  'author.isViewer', 'author.type', 'author.accountableHuman', 'threads.unresolved', 'readiness.conflict', 'checks.required', 'wait.vsTeamP75',
  'size.overBudget', 'readiness.ready', 'fastPath.eligible',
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
      if (record !== undefined) for (const [id, v] of queueFacts(record)) into.set(id, v);
      return Promise.resolve();
    },
  } as FactProvider;
}

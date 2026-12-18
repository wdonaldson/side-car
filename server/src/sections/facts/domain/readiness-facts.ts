import type { PullRequestDetail } from '@prdash/contracts';
import { latestVotes, type Readiness, type ReadinessLine } from './readiness.js';

// The catalogue facts a PR's readiness gives (F05 T007, data-model "Facts filled"). Pure, over the one `readinessOf` answer, so a fact
// can never disagree with the checklist. A fact the readiness does not know is left out of the map: the engine reads an unfilled fact as
// `unknown`, never as false, 0 or none.

export type RequiredChecks = 'passing' | 'failing' | 'pending' | 'none' | 'unknown';

const lineOf = (r: Pick<Readiness, 'lines'>, id: ReadinessLine['id']): ReadinessLine | undefined => r.lines.find((l) => l.id === id);

/** The state of the checks the platform requires. `none`: nothing is required, which is not the same as passing. */
export function requiredChecksOf(r: Pick<Readiness, 'lines'>): RequiredChecks {
  const line = lineOf(r, 'checks');
  if (line === undefined || line.state === 'unknown') return 'unknown';
  if (line.state === 'not-met') return 'failing';
  if (line.state === 'waiting') return 'pending';
  return (line.checks ?? []).some((c) => c.required === true) ? 'passing' : 'none';
}

export type ReadinessFactValue = boolean | number | string | readonly string[];

/** What the readiness (and the PR's own mergeability) say, by fact id. */
export function readinessFacts(r: Readiness, detail: Pick<PullRequestDetail, 'mergeable' | 'votes'>): Map<string, ReadinessFactValue> {
  const { mergeable } = detail;
  const out = new Map<string, ReadinessFactValue>();
  if (r.state !== 'unknown') out.set('readiness.ready', r.state === 'ready');

  const conflicts = lineOf(r, 'conflicts');
  if (conflicts !== undefined && conflicts.state !== 'unknown') out.set('readiness.conflict', conflicts.state === 'not-met');
  if (mergeable === 'mergeable' || mergeable === 'conflicting') out.set('readiness.mergeable', mergeable === 'mergeable');

  const checks = requiredChecksOf(r);
  if (checks !== 'unknown') {
    out.set('checks.required', checks);
    out.set('checks.failingNames', (lineOf(r, 'checks')?.checks ?? []).filter((c) => c.required === true && c.state === 'failure').map((c) => c.name));
  }

  const approvals = lineOf(r, 'approvals');
  if (approvals?.counts !== undefined) {
    const { have, need } = approvals.counts;
    out.set('approvals.count', have);
    if (typeof need === 'number') {
      out.set('approvals.required', need);
      out.set('approvals.remaining', Math.max(0, need - have));
    }
    // The votes are always read, so "nobody asked for changes" is known even when the number needed is not. Each reviewer's latest vote counts.
    out.set('approvals.changesRequested', latestVotes(detail.votes).some((v) => v.value === 'changes-requested' || v.value === 'rejected'));
  }

  const work = lineOf(r, 'workItem');
  if (work !== undefined && work.state !== 'unknown') out.set('workItem.linked', work.state === 'met');
  return out;
}

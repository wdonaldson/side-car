// The criteria editor's preview and explain (F17 T024, AC-F17-2.1, AC-F17-2.2): a compiled criterion judged over the PRs in the queue, with
// the same facts and the same derived facts (risk tier, fast path) the queue's own views read, so a preview cannot say something the
// queue would not. It reads and writes nothing else: no setting, no platform, no history. A fact the queue has no value for is `unknown`
// in the trace and leaves the PR out of the draft's matches, never a miss; the draft's `unknown` count says how many.

import type { CompiledCriterion, Criterion, Principal, Tri } from '@prdash/contracts';
import type { CriteriaMatcher, MatchedPr, MatchReport } from '../../criteria/index.js';
import { byRank, type QueueReadPort, type QueueRecord } from '../domain/queue.js';
import { createSnapshotFactory, type ViewSetFactoryDeps } from './engine-views.js';

export interface CriteriaMatcherDeps extends ViewSetFactoryDeps {
  port: QueueReadPort;
  /** The criteria in force for the reader, which define the derived facts (`risk.tier`, `fastPath.eligible`). */
  inForce: (who: Principal) => Promise<readonly Criterion[]>;
  /** Whether drafts are in the queue: the preview leaves out the PRs the queue leaves out. */
  showDrafts: (who: Principal) => Promise<boolean>;
}

export function createCriteriaMatcher(deps: CriteriaMatcherDeps): CriteriaMatcher {
  const { snapshots } = createSnapshotFactory(deps);

  return {
    async preview(who, draft, current, limit): Promise<MatchReport> {
      const all = await deps.port.list(who);
      const records = (await deps.showDrafts(who)) ? all : all.filter((r) => r.draft !== true);
      const snapshotOf = snapshots(who, await deps.inForce(who));
      const matched = (r: QueueRecord, now: Tri, before: Tri | 'none', c: CompiledCriterion): MatchedPr => ({
        prKey: r.prKey, repo: r.repo, number: r.number, title: r.title, now, before, trace: c.explain(snapshotOf(r)),
      });
      let was = 0;
      let matching = 0;
      let unknown = 0;
      const joins: QueueRecord[] = [];
      const leaves: QueueRecord[] = [];
      const verdicts = new Map<string, { now: Tri; before: Tri | 'none' }>();
      for (const r of records) {
        const s = snapshotOf(r);
        const now = draft.eval(s);
        const before = current === undefined ? 'none' : current.eval(s);
        verdicts.set(r.prKey, { now, before });
        if (before === true) was++;
        if (now === true) matching++;
        if (now === 'unknown') unknown++;
        if (now === true && before !== true) joins.push(r);
        if (before === true && now !== true) leaves.push(r);
      }
      const list = (rs: QueueRecord[]): MatchedPr[] =>
        [...rs].sort(byRank).slice(0, limit).map((r) => matched(r, (verdicts.get(r.prKey) as { now: Tri }).now, (verdicts.get(r.prKey) as { before: Tri | 'none' }).before, draft));
      return { considered: records.length, was, matching, unknown, joined: joins.length, left: leaves.length, joins: list(joins), leaves: list(leaves) };
    },

    async explain(who, criterion, prKey) {
      const record = (await deps.port.list(who)).find((r) => r.prKey === prKey);
      if (record === undefined) return undefined;
      const snapshot = snapshots(who, await deps.inForce(who))(record);
      return { result: criterion.eval(snapshot), trace: criterion.explain(snapshot) };
    },
  };
}

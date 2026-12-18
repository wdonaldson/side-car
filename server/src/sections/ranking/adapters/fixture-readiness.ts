// The merge readiness of a fixture row (F05 T026): a stated result for each fixture PR, worked out from the same few fields the row shows
// (its checks, approvals, open threads, conflict, work item, author), so the fixture queue's rows, its "Ready to merge" view and the action
// column agree, the way the real queue's do because they read one `readinessOf`. The fixture has no platform rules to read; this is its stand-in.
// It is a fixture: nothing here is used by the real queue.

import type { QueueAuthor, QueueReadiness, QueueReadinessLine } from '@prdash/shared';

export interface FixtureMerge {
  checks: 'pass' | 'fail' | 'running';
  appr: readonly [number, number];
  threads?: number;
  conflict?: boolean;
  workItem?: string;
  author: QueueAuthor;
}

export function fixtureReadiness(s: FixtureMerge): QueueReadiness {
  const [have, need] = s.appr;
  const open = s.threads ?? 0;
  const owner =
    s.author.kind === 'human' ? s.author.name : s.author.kind === 'agent' ? s.author.directedBy : undefined;
  const lines: QueueReadinessLine[] = [
    {
      id: 'checks',
      state: s.checks === 'pass' ? 'met' : s.checks === 'running' ? 'waiting' : 'not-met',
      gates: true,
      text: s.checks === 'pass' ? 'all required passed' : s.checks === 'running' ? 'required checks running' : 'a required check failed',
    },
    { id: 'approvals', state: have >= need ? 'met' : 'not-met', gates: true, text: `${String(have)} of ${String(need)} required`, counts: { have, need } },
    { id: 'threads', state: open === 0 ? 'met' : 'not-met', gates: true, text: open === 0 ? 'none open' : `${String(open)} unresolved`, open },
    { id: 'conflicts', state: s.conflict === true ? 'not-met' : 'met', gates: true, text: s.conflict === true ? 'conflicts with the base' : 'none' },
    owner === undefined ? { id: 'owner', state: 'not-met', gates: false, text: 'none: assign one' } : { id: 'owner', state: 'met', gates: false, text: owner },
    s.workItem === undefined || s.workItem === 'none linked'
      ? { id: 'workItem', state: 'not-met', gates: false, text: 'none linked' }
      : { id: 'workItem', state: 'met', gates: false, text: '1 linked' },
  ];
  const blockers = lines.filter((l) => l.gates && l.state !== 'met').map((l) => l.id);
  return { state: blockers.length === 0 ? 'ready' : 'not-ready', lines, blockers, unknownBecause: [] };
}

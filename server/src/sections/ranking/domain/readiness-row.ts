import type { QueueItem } from '@prdash/shared';
import type { Readiness } from '../../facts/index.js';

// The queue row's merge fields (`checks`, `approvals`, `openThreads`, `conflict`) are read from the PR's readiness, the one answer the checklist,
// the facts and the "Ready to merge" view also read (F05 T008, plan P1 and P6). Nothing here decides anything the readiness has not: an unknown
// line stays unknown, a gap in the rules is never read as a pass.

type Row = Pick<QueueItem, 'checks' | 'approvals' | 'openThreads' | 'conflict'>;

export function rowFromReadiness(readiness: Readiness): Row {
  const line = (id: Readiness['lines'][number]['id']) => readiness.lines.find((l) => l.id === id);
  const checks = line('checks');
  const approvals = line('approvals');
  const threads = line('threads');
  const conflicts = line('conflicts');
  return {
    checks:
      checks === undefined || checks.state === 'unknown' ? 'unknown'
      : checks.state === 'not-met' ? 'fail'
      : checks.state === 'waiting' ? 'running'
      // Met: "none" when nothing is required of the checks, else they passed (an optional check that fails is listed apart and does not change this).
      : (checks.checks ?? []).some((c) => c.required === true) ? 'pass' : 'none',
    approvals: { have: approvals?.counts?.have ?? 0, need: approvals?.counts?.need ?? 'unknown' },
    openThreads: threads?.open ?? 0,
    conflict: conflicts === undefined || conflicts.state === 'unknown' ? 'unknown' : conflicts.state === 'not-met',
  };
}

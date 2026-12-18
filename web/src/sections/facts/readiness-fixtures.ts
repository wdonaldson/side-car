import type { QueueReadiness, QueueReadinessLine } from '@prdash/shared';

// Fictional readiness results for the checklist's tests and stories (F05 T009): one per kind of line and state. Names are made up.

type Line = QueueReadinessLine;
const line = (l: Partial<Line> & Pick<Line, 'id' | 'state' | 'text'>): Line => ({ gates: true, ...l });

const checksMet = line({ id: 'checks', state: 'met', text: '2 of 2 required passed', checks: [{ name: 'build', state: 'success', required: true }, { name: 'unit-tests', state: 'success', required: true }, { name: 'coverage-report', state: 'failure', required: false }] });
const approvalsMet = line({ id: 'approvals', state: 'met', text: '1 of 1', counts: { have: 1, need: 1 } });
const threadsMet = line({ id: 'threads', state: 'met', text: 'none unresolved', open: 0 });
const conflictsMet = line({ id: 'conflicts', state: 'met', text: 'no conflicts' });
const ownerMet = line({ id: 'owner', state: 'met', text: 'priya-raman', gates: false });
const workMet = line({ id: 'workItem', state: 'met', text: 'ACME-412', gates: false });

export const READY: QueueReadiness = { state: 'ready', lines: [checksMet, approvalsMet, threadsMet, conflictsMet, ownerMet, workMet], blockers: [], unknownBecause: [] };

export const CHECK_FAILING: QueueReadiness = {
  state: 'not-ready',
  lines: [
    line({ id: 'checks', state: 'not-met', text: '1 of 2 required failed', checks: [{ name: 'build', state: 'failure', required: true }, { name: 'unit-tests', state: 'success', required: true }, { name: 'coverage-report', state: 'pending', required: false }] }),
    approvalsMet, threadsMet, conflictsMet, ownerMet, workMet,
  ],
  blockers: ['checks'],
  unknownBecause: [],
};

export const WAITING: QueueReadiness = {
  state: 'not-ready',
  lines: [line({ id: 'checks', state: 'waiting', text: '1 of 2 required still running', checks: [{ name: 'build', state: 'pending', required: true }, { name: 'unit-tests', state: 'success', required: true }] }), approvalsMet, threadsMet, conflictsMet, ownerMet, workMet],
  blockers: ['checks'],
  unknownBecause: [],
};

export const APPROVALS_SHORT: QueueReadiness = {
  state: 'not-ready',
  lines: [
    checksMet,
    line({
      id: 'approvals', state: 'not-met', text: '1 of 2, 1 required reviewer to go', counts: { have: 1, need: 2 },
      reviewers: [{ name: 'acme/payments-owners', kind: 'team', state: 'waiting' }, { name: 'sam-okafor', kind: 'account', state: 'approved' }, { name: 'jun-takeda', kind: 'account', state: 'changes-requested' }],
    }),
    threadsMet, conflictsMet, ownerMet, workMet,
  ],
  blockers: ['approvals'],
  unknownBecause: [],
};

export const THREADS_AND_CONFLICT: QueueReadiness = {
  state: 'not-ready',
  lines: [checksMet, approvalsMet, line({ id: 'threads', state: 'not-met', text: '3 threads unresolved', open: 3 }), line({ id: 'conflicts', state: 'not-met', text: 'conflicts with the target branch' }), ownerMet, workMet],
  blockers: ['threads', 'conflicts'],
  unknownBecause: [],
};

/** Nothing the platform requires is unmet, but the rules could not be read: every line that depends on them is "not known" with its cause. */
export const RULES_UNREADABLE: QueueReadiness = {
  state: 'unknown',
  lines: [
    line({ id: 'checks', state: 'unknown', cause: 'rules-unreadable', text: 'not known which checks are required', checks: [{ name: 'build', state: 'success', required: 'unknown' }, { name: 'lint', state: 'failure', required: 'unknown' }] }),
    line({ id: 'approvals', state: 'unknown', cause: 'rules-unreadable', text: '0, how many are needed is not known', counts: { have: 0, need: 'unknown' } }),
    line({ id: 'threads', state: 'unknown', gates: false, cause: 'rules-unreadable', text: '1 thread unresolved, whether they block is not known', open: 1 }),
    conflictsMet,
    line({ id: 'owner', state: 'unknown', gates: false, cause: 'owner-not-known', text: 'not known' }),
    line({ id: 'workItem', state: 'not-met', gates: false, text: 'none linked' }),
  ],
  blockers: [],
  unknownBecause: [{ line: 'checks', cause: 'rules-unreadable' }, { line: 'approvals', cause: 'rules-unreadable' }, { line: 'threads', cause: 'rules-unreadable' }, { line: 'owner', cause: 'owner-not-known' }],
};

export const RULES_NOT_READ: QueueReadiness = {
  state: 'unknown',
  lines: [
    line({ id: 'checks', state: 'unknown', cause: 'rules-not-read', text: 'not known which checks are required', checks: [{ name: 'build', state: 'success', required: 'unknown' }] }),
    line({ id: 'approvals', state: 'unknown', cause: 'rules-not-read', text: '1, how many are needed is not known', counts: { have: 1, need: 'unknown' } }),
    line({ id: 'conflicts', state: 'unknown', cause: 'not-computed', text: 'the platform has not worked out mergeability' }),
  ],
  blockers: [],
  unknownBecause: [{ line: 'checks', cause: 'rules-not-read' }, { line: 'approvals', cause: 'rules-not-read' }, { line: 'conflicts', cause: 'not-computed' }],
};

export const DRAFT: QueueReadiness = {
  state: 'not-ready',
  lines: [checksMet, approvalsMet, threadsMet, conflictsMet, ownerMet, workMet, line({ id: 'draft', state: 'not-met', text: 'a draft cannot merge' })],
  blockers: ['draft'],
  unknownBecause: [],
};

/** A requirement the platform makes gates; one it does not make is shown and marked as not required. */
export const GATING_AND_NOT: QueueReadiness = {
  state: 'not-ready',
  lines: [
    checksMet, approvalsMet, line({ id: 'threads', state: 'not-met', gates: false, text: '2 threads unresolved' }), conflictsMet,
    line({ id: 'workItem', state: 'not-met', gates: true, text: 'required by policy: none linked' }),
    line({ id: 'upToDate', state: 'not-met', text: 'the branch is behind its base' }),
  ],
  blockers: ['workItem', 'upToDate'],
  unknownBecause: [],
};

const LONG = 'continuous-integration/very-long-pipeline-name-for-the-nightly-end-to-end-regression-suite-with-the-browser-matrix-and-more-words';
export const LONG_NAMES: QueueReadiness = {
  state: 'not-ready',
  lines: [
    line({ id: 'checks', state: 'not-met', text: '1 of 1 required failed', checks: [{ name: LONG, state: 'failure', required: true }, { name: `${LONG}-optional`, state: 'success', required: false }] }),
    line({ id: 'approvals', state: 'not-met', text: '0 of 1, 1 required reviewer to go', counts: { have: 0, need: 1 }, reviewers: [{ name: 'contoso-engineering/platform-architecture-review-board-members', kind: 'team', state: 'waiting' }] }),
  ],
  blockers: ['checks', 'approvals'],
  unknownBecause: [],
};

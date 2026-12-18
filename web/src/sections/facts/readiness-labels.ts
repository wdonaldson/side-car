import { READINESS_CAUSE_TEXT, type QueueReadiness, type QueueReadinessLine } from '@prdash/shared';

// The words of the merge readiness checklist (F05 T009, FR-002 to FR-006, FR-017). Nothing here decides anything: the server's
// `readiness` is shown as it came, and what it did not say is "not known" with its cause in words, never a good state.

export type LineId = QueueReadinessLine['id'];
export type LineState = QueueReadinessLine['state'];
export type Cause = NonNullable<QueueReadinessLine['cause']>;

/** The lines in the order the checklist shows them (FR-002). The server sends them in this order; a stray order is put right. */
export const LINE_ORDER: readonly LineId[] = ['checks', 'approvals', 'threads', 'conflicts', 'owner', 'workItem', 'draft', 'upToDate'];

export const LINE_LABEL: Readonly<Record<LineId, string>> = {
  checks: 'Required checks',
  approvals: 'Approvals',
  threads: 'Threads',
  conflicts: 'Conflicts',
  owner: 'Accountable human',
  workItem: 'Linked work item',
  draft: 'Draft',
  upToDate: 'Branch up to date',
};

export const STATE_WORD: Readonly<Record<LineState, string>> = { met: 'Met', 'not-met': 'Not met', waiting: 'Waiting', unknown: 'Not known' };

/** State is shown by an icon and a word, never by colour alone. */
export const STATE_ICON = { met: 'check', 'not-met': 'close', waiting: 'spinner', unknown: 'info' } as const;

export const CHECK_WORD = { pending: 'running', success: 'passed', failure: 'failed', neutral: 'neutral', skipped: 'skipped' } as const;

export const REVIEWER_WORD = { approved: 'approved', waiting: 'waiting', 'changes-requested': 'changes requested' } as const;

/** A name the platform gave (a check, a policy, a team) is text, cut for the page; the whole name stays in the title. */
export const NAME_MAX = 80;
export const clip = (name: string): string => (name.length <= NAME_MAX ? name : `${name.slice(0, NAME_MAX - 1)}…`);

export const causeText = (cause: Cause | undefined): string | undefined => (cause === undefined ? undefined : READINESS_CAUSE_TEXT[cause]);

/** The lines in checklist order, each once. */
export const orderedLines = (r: QueueReadiness): QueueReadinessLine[] =>
  [...r.lines].sort((a, b) => LINE_ORDER.indexOf(a.id) - LINE_ORDER.indexOf(b.id));

export interface Summary {
  /** One word: ready, not ready or not known. */
  word: 'ready' | 'not ready' | 'not known';
  /** The first thing in the way, or the first thing not known and why; absent when it is ready. */
  detail?: string;
}

/** The collapsed section's header (FR-001, FR-003, FR-017): no readiness from the server is "not known", with the cause. */
export function summaryOf(r: QueueReadiness | undefined): Summary {
  if (r === undefined) return { word: 'not known', detail: READINESS_CAUSE_TEXT['not-cached'] };
  const lines = orderedLines(r);
  if (r.state === 'ready') return { word: 'ready' };
  if (r.state === 'not-ready') {
    const first = r.blockers.find((b) => lines.some((l) => l.id === b));
    const line = lines.find((l) => l.id === first);
    return line === undefined ? { word: 'not ready' } : { word: 'not ready', detail: `${LINE_LABEL[line.id]}: ${line.text}` };
  }
  const why = r.unknownBecause[0];
  const line = why === undefined ? undefined : lines.find((l) => l.id === why.line);
  return why === undefined ? { word: 'not known' } : { word: 'not known', detail: `${LINE_LABEL[why.line]}: ${line?.text ?? ''}${line === undefined ? '' : ' '}(${READINESS_CAUSE_TEXT[why.cause]})`.replace(': (', ': (') };
}

type CheckRow = NonNullable<QueueReadinessLine['checks']>[number];

/** Checks apart by what the platform requires of them (FR-004): the required, the optional, and the ones whose status is not known. */
export function groupChecks(checks: readonly CheckRow[] | undefined): { required: CheckRow[]; optional: CheckRow[]; notKnown: CheckRow[] } {
  const all = checks ?? [];
  return {
    required: all.filter((c) => c.required === true),
    optional: all.filter((c) => c.required === false),
    notKnown: all.filter((c) => c.required === 'unknown'),
  };
}

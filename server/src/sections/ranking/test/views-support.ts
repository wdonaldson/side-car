// The built-in views as the tests read them: each view's verdict for a record, decided by the criteria engine over the built-in pack
// (F17 T015). The expected membership in the parity test is written out in the test, never derived from this.
import { QUEUE_VIEW_IDS, type QueueReadiness, type QueueReadinessLine, type QueueViewId } from '@prdash/shared';
import { builtinViewSet, createQueue as create, selectQueue as select, type QueueRecord, type ViewRecord } from '../index.js';

const set = builtinViewSet();

export interface BuiltinView {
  label: string;
  group: string;
  hint: string;
  matches(r: ViewRecord): boolean;
}

export const VIEWS = Object.fromEntries(
  QUEUE_VIEW_IDS.map((id) => {
    const spec = set.views.find((v) => v.id === id);
    if (spec === undefined) throw new Error(`the built-in pack has no view "${id}"`);
    return [id, { label: spec.label, group: spec.group, hint: spec.hint, matches: (r: ViewRecord) => set.verdicts(r).get(id) === true }];
  }),
) as Record<(typeof QUEUE_VIEW_IDS)[number], BuiltinView>;

/** The views a PR is in, in the order the left column lists them. */
export const membership = (r: ViewRecord): QueueViewId[] => QUEUE_VIEW_IDS.filter((id) => VIEWS[id].matches(r));

/** `selectQueue` over the built-in views, for the tests that are not about which views there are. */
export const selectQueue = (all: readonly QueueRecord[], q: Parameters<typeof select>[1], opts: { showDrafts?: boolean; views?: ReturnType<typeof builtinViewSet> } = {}): ReturnType<typeof select> => select(all, q, { views: set, ...opts });

/** `createQueue` over the built-in views. */
export const createQueue = (deps: Omit<Parameters<typeof create>[0], 'views'> & { views?: Parameters<typeof create>[0]['views'] }): ReturnType<typeof create> => create({ views: () => Promise.resolve(set), ...deps });

/**
 * The readiness a test record would carry, worked out from the merge fields the record states (its checks, approvals, open threads and conflict),
 * for the tests of the views: the server now reads the one result, never the row's fields (F05 T026, FR-009), so a record that states its merge
 * fields states its readiness the same way. A record that sets `readiness` itself keeps it.
 */
export function rowReadiness(r: Pick<QueueRecord, 'checks' | 'approvals' | 'openThreads' | 'conflict'>): QueueReadiness {
  const unknown = (id: QueueReadinessLine['id'], text: string): QueueReadinessLine => ({ id, state: 'unknown', gates: true, cause: 'not-provided', text });
  const lines: QueueReadinessLine[] = [
    r.checks === 'unknown'
      ? unknown('checks', 'not known')
      : { id: 'checks', state: r.checks === 'pass' || r.checks === 'none' ? 'met' : r.checks === 'running' ? 'waiting' : 'not-met', gates: true, text: r.checks },
    r.approvals.need === 'unknown'
      ? unknown('approvals', 'not known')
      : { id: 'approvals', state: r.approvals.have >= r.approvals.need ? 'met' : 'not-met', gates: true, text: `${String(r.approvals.have)} of ${String(r.approvals.need)}`, counts: { have: r.approvals.have, need: r.approvals.need } },
    { id: 'threads', state: r.openThreads === 0 ? 'met' : 'not-met', gates: true, text: `${String(r.openThreads)} open`, open: r.openThreads },
    r.conflict === 'unknown' ? unknown('conflicts', 'not known') : { id: 'conflicts', state: r.conflict ? 'not-met' : 'met', gates: true, text: r.conflict ? 'conflicts' : 'none' },
  ];
  const blockers = lines.filter((l) => l.gates && (l.state === 'not-met' || l.state === 'waiting')).map((l) => l.id);
  const unknownBecause = lines.filter((l) => l.state === 'unknown').map((l) => ({ line: l.id, cause: 'not-provided' as const }));
  return { state: blockers.length > 0 ? 'not-ready' : unknownBecause.length > 0 ? 'unknown' : 'ready', lines, blockers, unknownBecause };
}

/** A record with its readiness derived from its merge fields, unless it states one. */
export const withReadiness = (r: QueueRecord): QueueRecord => (r.readiness === undefined ? { ...r, readiness: rowReadiness(r) } : r);

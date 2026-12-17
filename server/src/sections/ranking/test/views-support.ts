// The built-in views as the tests read them: each view's verdict for a record, decided by the criteria engine over the built-in pack
// (F17 T015). The expected membership in the parity test is written out in the test, never derived from this.
import { QUEUE_VIEW_IDS, type QueueViewId } from '@prdash/shared';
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

// A small fictional set of criteria for the stories and tests of the criteria panel (Contoso and Acme only): a built-in view, a
// locked platform view, a custom view, one turned off, one that matches nothing, and the floors. The service's own data comes from
// the built-in pack; this is only what the panel needs.
import { ApiError, type ApiClient, type CriteriaFloorsResponse, type CriteriaItem, type CriteriaListResponse } from '@prdash/shared';

export const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);
const DAY = 86_400_000;

const item = (over: Partial<CriteriaItem['criterion']> & { id: string; label: string }, rest: Partial<Omit<CriteriaItem, 'criterion'>> = {}): CriteriaItem => ({
  criterion: { schemaVersion: '1.0.0', kind: 'view', version: 1, enabled: true, when: { fact: 'size.linesChanged', op: 'lte', value: 50 }, ...over },
  locked: false,
  from: 'default',
  overriddenAt: [],
  issues: [],
  ...rest,
});

export const CRITERIA: CriteriaItem[] = [
  item({ id: 'view.waiting-on-me', label: 'Waiting on me', group: 'Views', version: 2 }),
  item({ id: 'view.github', label: 'GitHub', group: 'Views' }, { locked: true }),
  item({ id: 'view.custom.small-docs', label: 'Small docs PRs', group: 'Custom', version: 4 }, { from: { level: 'global', key: 'global' } }),
  item({ id: 'view.past-p75-wait', label: 'Past p75 wait', group: 'Views', enabled: false }),
  item({ id: 'urgency.stale-review', label: 'Review waiting past p75', kind: 'urgency', group: 'Urgency', version: 3 }, { from: { level: 'repo', key: 'gh:github.com/acme/api' } }),
];

export const QUIET: CriteriaItem[] = CRITERIA.map((c) => (c.criterion.id === 'view.custom.small-docs' ? { ...c, matchesNothingSince: NOW - 41 * DAY } : c));

export const BROKEN: CriteriaItem[] = CRITERIA.map((c) =>
  c.criterion.id === 'view.custom.small-docs' ? { ...c, issues: [{ criterionId: c.criterion.id, path: 'when.fact', message: 'reads a fact that does not exist: size.linez' }] } : c,
);

export const FLOORS: CriteriaFloorsResponse['floors'] = [
  { id: 'ai-quarantine', text: 'AI findings never make a PR lower risk or part of a fast path.' },
  { id: 'no-write', text: 'A criterion never approves, merges or comments on a PR.' },
];

export interface FakeCriteriaOptions {
  criteria?: CriteriaItem[];
  floors?: CriteriaFloorsResponse['floors'];
  /** The first read fails with this. */
  fail?: ApiError;
  /** The read never answers: the loading state. */
  never?: boolean;
}

/** An in-memory stand-in for the two read routes; `set` is what the service says from now on, after a change. */
export function fakeCriteriaApi(opts: FakeCriteriaOptions = {}): Pick<ApiClient, 'criteria' | 'criteriaFloors'> & { set: (next: CriteriaItem[]) => void; reads: number } {
  let criteria = opts.criteria ?? CRITERIA;
  let fail = opts.fail;
  const api = {
    reads: 0,
    set: (next: CriteriaItem[]) => {
      criteria = next;
    },
    criteria: (): Promise<CriteriaListResponse> => {
      api.reads += 1;
      if (opts.never === true) return new Promise<CriteriaListResponse>(() => undefined);
      if (fail !== undefined) {
        const e = fail;
        fail = undefined;
        return Promise.reject(e);
      }
      return Promise.resolve({ scope: { level: 'global', key: 'global' }, criteria });
    },
    criteriaFloors: (): Promise<CriteriaFloorsResponse> => Promise.resolve({ floors: opts.floors ?? FLOORS }),
  };
  return api as typeof api & Pick<ApiClient, 'criteria' | 'criteriaFloors'>;
}

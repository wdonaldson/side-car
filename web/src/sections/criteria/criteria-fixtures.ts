// A small fictional set of criteria for the stories and tests of the criteria panel (Contoso and Acme only): a built-in view, a
// locked platform view, a custom view, one turned off, one that matches nothing, and the floors. The service's own data comes from
// the built-in pack; this is only what the panel needs.
import {
  ApiError,
  type CriteriaFact,
  type CriteriaFactsResponse,
  type CriteriaFloorsResponse,
  type CriteriaIssue,
  type CriteriaItem,
  type CriteriaListResponse,
  type CriteriaPreviewRequest,
  type CriteriaRemoveRequest,
  type CriteriaPreviewResponse,
  type CriteriaRestoreRequest,
  type CriteriaSaveRequest,
  type CriteriaVersionsResponse,
  type CriteriaWriteResponse,
  type CriterionDetailResponse,
  type CriterionDto,
} from '@prdash/shared';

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
  item(
    {
      id: 'view.custom.small-docs',
      label: 'Small docs PRs',
      group: 'Custom',
      version: 4,
      description: 'Small changes that only touch documentation.',
      when: {
        all: [
          { fact: 'size.linesChanged', op: 'lte', value: 50 },
          { any: [{ fact: 'checks.required', op: 'eq', value: 'passing' }, { not: { fact: 'reviewers.viewerRequested', op: 'eq', value: true } }] },
          { allFiles: { fact: 'file.path', op: 'glob', value: ['docs/**', '*.md'] } },
        ],
      },
    },
    { from: { level: 'global', key: 'global' } },
  ),
  item({ id: 'view.past-p75-wait', label: 'Past p75 wait', group: 'Views', enabled: false }),
  item(
    {
      id: 'urgency.stale-review',
      label: 'Review waiting past p75',
      kind: 'urgency',
      group: 'Urgency',
      version: 3,
      params: { days: { type: 'integer', default: 3, min: 1, max: 10 }, paths: { type: 'string[]', default: ['docs/**'] } },
      when: { all: [{ fact: 'reviewers.viewerRequested', op: 'eq', value: true }, { fact: 'wait.onViewer', op: 'gte', value: { duration: { param: 'days' }, unit: 'businessDays' } }] },
      then: { urgency: 'soon' },
    },
    { from: { level: 'repo', key: 'gh:github.com/acme/api' }, overriddenAt: [{ level: 'repo', key: 'gh:github.com/acme/api' }] },
  ),
];

/** The scopes that hold an override in the fixture set: what the list route says beside the items. */
export const OVERRIDE_SCOPES: CriteriaListResponse['overrideScopes'] = [{ level: 'repo', key: 'gh:github.com/acme/api', count: 1 }];

/** The custom view the editor tests and stories open. */
export const SMALL_DOCS: CriterionDto = CRITERIA.find((c) => c.criterion.id === 'view.custom.small-docs')?.criterion as CriterionDto;

export const QUIET: CriteriaItem[] = CRITERIA.map((c) => (c.criterion.id === 'view.custom.small-docs' ? { ...c, matchesNothingSince: NOW - 41 * DAY } : c));

export const BROKEN: CriteriaItem[] = CRITERIA.map((c) =>
  c.criterion.id === 'view.custom.small-docs' ? { ...c, issues: [{ criterionId: c.criterion.id, path: 'when.fact', message: 'reads a fact that does not exist: size.linez' }] } : c,
);

export const FLOORS: CriteriaFloorsResponse['floors'] = [
  { id: 'ai-quarantine', text: 'AI findings never make a PR lower risk or part of a fast path.' },
  { id: 'no-write', text: 'A criterion never approves, merges or comments on a PR.' },
];

const fact = (f: Partial<CriteriaFact> & Pick<CriteriaFact, 'id' | 'type' | 'label'>): CriteriaFact => ({
  description: `${f.label}.`,
  example: null,
  origin: 'platform',
  stratum: 0,
  platforms: ['github', 'ado'],
  viewerRelative: false,
  available: true,
  section: 'sync',
  ...f,
});

/** A few facts of each kind, as the catalogue route lists them (fictional descriptions). */
export const FACTS: CriteriaFactsResponse = {
  catalogVersion: '1.0.0',
  operators: [
    { op: 'eq', appliesTo: ['bool', 'int', 'duration', 'ratio', 'enum', 'string', 'ref'], template: '{label} is {value}' },
    { op: 'in', appliesTo: ['int', 'enum', 'string', 'ref'], template: '{label} is one of {value}' },
    { op: 'lt', appliesTo: ['int', 'duration', 'ratio'], template: '{label} is below {value}' },
    { op: 'lte', appliesTo: ['int', 'duration', 'ratio'], template: '{label} is at most {value}' },
    { op: 'gt', appliesTo: ['int', 'duration', 'ratio'], template: '{label} is above {value}' },
    { op: 'gte', appliesTo: ['int', 'duration', 'ratio'], template: '{label} is at least {value}' },
    { op: 'between', appliesTo: ['int', 'duration', 'ratio'], template: '{label} is between {value}' },
    { op: 'containsAny', appliesTo: ['string', 'string[]', 'ref[]'], template: '{label} has any of {value}' },
    { op: 'containsAll', appliesTo: ['string', 'string[]', 'ref[]'], template: '{label} has all of {value}' },
    { op: 'isEmpty', appliesTo: ['string', 'ref', 'string[]', 'ref[]', 'file-list'], template: '{label} is empty' },
    { op: 'count', appliesTo: ['string[]', 'ref[]', 'file-list'], template: '{label} has {value} entries' },
    { op: 'glob', appliesTo: ['string'], template: '{label} matches {value}' },
  ],
  facts: [
    fact({ id: 'platform', type: 'enum', label: 'Platform', enumValues: ['github', 'ado'] }),
    fact({ id: 'labels', type: 'string[]', label: 'Labels' }),
    fact({ id: 'repo', type: 'string', label: 'Repository' }),
    fact({ id: 'size.linesChanged', type: 'int', unit: 'lines', label: 'Changed lines' }),
    fact({ id: 'size.files', type: 'int', label: 'Changed files', deprecated: '1.0.0' }),
    fact({ id: 'checks.required', type: 'enum', label: 'Required checks', enumValues: ['passing', 'failing', 'pending', 'none'] }),
    fact({ id: 'reviewers.viewerRequested', type: 'bool', label: 'You are a requested reviewer', viewerRelative: true }),
    fact({ id: 'wait.onViewer', type: 'duration', label: 'Waiting on you', section: 'metrics', stratum: 1, origin: 'derived', viewerRelative: true }),
    fact({ id: 'workItem.priority', type: 'int', label: 'Work item priority', platforms: ['ado'], available: false }),
    fact({ id: 'ai.highestSeverity', type: 'enum', label: 'Highest AI severity', enumValues: ['high', 'medium', 'low'], origin: 'ai', stratum: 4, section: 'agent-runner' }),
    fact({ id: 'file.path', type: 'string', label: 'File path', perFile: true, section: 'facts', stratum: 1, origin: 'derived' }),
    fact({ id: 'file.lines', type: 'int', unit: 'lines', label: 'File lines changed', perFile: true, section: 'facts', stratum: 1, origin: 'derived' }),
  ],
};

export interface FakeCriteriaOptions {
  criteria?: CriteriaItem[];
  /** What the list says beside the items: the scopes that hold an override, and how many the asked scope holds. */
  overrideScopes?: CriteriaListResponse['overrideScopes'];
  overrideCount?: number;
  /** A reset the service refuses, with its words. */
  refuseReset?: string;
  floors?: CriteriaFloorsResponse['floors'];
  /** The first read fails with this. */
  fail?: ApiError;
  /** The read never answers: the loading state. */
  never?: boolean;
  /** What the service refuses a save for (the validator), by criterion; none by default. */
  refuse?: (criterion: CriterionDto) => CriteriaIssue[];
  /** The history's latest version of each criterion, as the detail route says (a criterion not named is 0). */
  latest?: Record<string, number>;
  /** The detail read fails with this. */
  failDetail?: ApiError;
  /** What the preview answers for a draft; the default is `PREVIEW`. */
  preview?: (req: CriteriaPreviewRequest) => CriteriaPreviewResponse | Promise<CriteriaPreviewResponse>;
  /** The preview fails with this. */
  failPreview?: ApiError;
  /** The versions of each criterion, newest first; by default `latest` versions are made up, each with a different line cap. */
  history?: Record<string, CriteriaVersionsResponse['versions']>;
  /** What a restore is refused for (the validator, today); none by default. */
  refuseRestore?: (criterion: CriterionDto) => CriteriaIssue[];
  /** The history read fails with this. */
  failHistory?: ApiError;
}

type Version = CriteriaVersionsResponse['versions'][number];
const capped = (node: unknown, cap: number): unknown => {
  if (Array.isArray(node)) return node.map((n) => capped(n, cap));
  if (typeof node === 'object' && node !== null) {
    const r = node as Record<string, unknown>;
    if (r['fact'] === 'size.linesChanged') return { ...r, value: cap };
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, capped(v, cap)]));
  }
  return node;
};
/** `latest` made-up versions of a criterion, newest first, the older ones with a lower cap on the changed lines. */
export function madeUpHistory(c: CriterionDto, latest: number): Version[] {
  return Array.from({ length: latest }, (_, i) => {
    const n = latest - i;
    return { version: n, action: n === 3 && latest > 3 ? 'restore' : 'save', restoredFrom: n === 3 && latest > 3 ? 1 : null, savedAt: NOW - (latest - n) * DAY, criterion: n === latest ? { ...c, version: n } : ({ ...c, version: n, when: capped(c.when, 10 * n) } as CriterionDto) };
  });
}

const line = (depth: number, result: 'true' | 'false' | 'unknown', text: string) => ({ depth, result, text });
/** A preview over 14 PRs of a fictional team: two would join, one would leave, two could not be judged. */
export const PREVIEW: Extract<CriteriaPreviewResponse, { ok: true }> = {
  ok: true,
  considered: 14,
  was: 5,
  matching: 6,
  unknown: 2,
  joined: 2,
  left: 1,
  joins: [
    {
      prKey: 'gh:github.com/acme/api#412', repo: 'acme/api', number: 412, title: 'Clarify the retry text in the docs', now: 'true', before: 'false',
      trace: [line(0, 'true', 'all of these hold'), line(1, 'true', 'Changed lines is at most 80: 34'), line(1, 'true', 'Checks is passing: passing')],
    },
    {
      prKey: 'ado:dev.azure.com/contoso/shop#88', repo: 'contoso/shop', number: 88, title: 'Rename the checkout banner', now: 'true', before: 'false',
      trace: [line(0, 'true', 'all of these hold'), line(1, 'true', 'Changed lines is at most 80: 12')],
    },
  ],
  leaves: [
    {
      prKey: 'gh:github.com/acme/web#97', repo: 'acme/web', number: 97, title: 'Update the sample config', now: 'false', before: 'true',
      trace: [line(0, 'false', 'all of these hold'), line(1, 'false', 'Changed lines is at most 80: 120')],
    },
  ],
};


/** An in-memory stand-in for the criteria routes; `set` is what the service says from now on, after a change; `saves` are the saves it took. */
export function fakeCriteriaApi(opts: FakeCriteriaOptions = {}) {
  let criteria = opts.criteria ?? CRITERIA;
  let fail = opts.fail;
  const latest: Record<string, number> = { ...(opts.latest ?? {}) };
  const logged: Record<string, Version[]> = { ...(opts.history ?? {}) };
  const rowsOf = (id: string): Version[] | undefined => logged[id];
  const api = {
    reads: 0,
    /** The scope each list read asked for. */
    asked: [] as ({ level?: string | undefined; key?: string | undefined } | undefined)[],
    resets: [] as CriteriaRemoveRequest[],
    saves: [] as CriteriaSaveRequest[],
    set: (next: CriteriaItem[]) => {
      criteria = next;
    },
    /** A save made "in another window": the history moves on without this editor knowing. */
    elsewhere: (id: string, criterion: CriterionDto) => {
      latest[id] = (latest[id] ?? 0) + 1;
      criteria = criteria.map((c) => (c.criterion.id === id ? { ...c, criterion: { ...criterion, version: latest[id] ?? 1 } } : c));
    },
    criteria: (query?: { level?: string | undefined; key?: string | undefined }): Promise<CriteriaListResponse> => {
      api.reads += 1;
      api.asked.push(query);
      if (opts.never === true) return new Promise<CriteriaListResponse>(() => undefined);
      if (fail !== undefined) {
        const e = fail;
        fail = undefined;
        return Promise.reject(e);
      }
      return Promise.resolve({
        scope: query?.level === undefined ? { level: 'global', key: 'global' } : { level: query.level as 'repo', key: query.key ?? '' },
        criteria,
        overrideCount: opts.overrideCount ?? 0,
        overrideScopes: opts.overrideScopes ?? [],
      });
    },
    criteriaFloors: (): Promise<CriteriaFloorsResponse> => Promise.resolve({ floors: opts.floors ?? FLOORS }),
    criteriaFacts: (): Promise<CriteriaFactsResponse> => Promise.resolve(FACTS),
    criterion: ({ id }: { id: string }): Promise<CriterionDetailResponse> => {
      if (opts.failDetail !== undefined) return Promise.reject(opts.failDetail);
      const item = criteria.find((c) => c.criterion.id === id);
      if (item === undefined) return Promise.reject(new ApiError(404, 'not-found', `There is no criterion ${id} at this scope.`));
      return Promise.resolve({ item, layers: [{ from: item.from, criterion: item.criterion }], latestVersion: latest[id] ?? 0 });
    },
    restores: [] as CriteriaRestoreRequest[],
    criterionVersions: ({ id }: { id: string }): Promise<CriteriaVersionsResponse> => {
      if (opts.failHistory !== undefined) return Promise.reject(opts.failHistory);
      const item = criteria.find((c) => c.criterion.id === id);
      const rows = rowsOf(id) ?? (item === undefined ? [] : madeUpHistory(item.criterion, latest[id] ?? 0));
      return Promise.resolve({ versions: rows });
    },
    restoreCriterion: (req: CriteriaRestoreRequest): Promise<CriteriaWriteResponse> => {
      api.restores.push(req);
      const id = req.criterionId;
      const item = criteria.find((c) => c.criterion.id === id);
      if (item?.locked === true) return Promise.resolve({ ok: false, reason: 'locked', message: `${id} is one of the platform views: it cannot be changed.` });
      if ((latest[id] ?? 0) !== req.fromVersion) return Promise.resolve({ ok: false, reason: 'stale', latest: latest[id] ?? 0 });
      const rows = rowsOf(id) ?? (item === undefined ? [] : madeUpHistory(item.criterion, latest[id] ?? 0));
      const old = rows.find((r) => r.version === req.toVersion);
      if (old === undefined) return Promise.resolve({ ok: false, reason: 'not-found', message: `There is no version ${String(req.toVersion)} of ${id}.` });
      const issues = opts.refuseRestore?.(old.criterion) ?? [];
      if (issues.length > 0) return Promise.resolve({ ok: false, reason: 'invalid', issues });
      const version = (latest[id] ?? 0) + 1;
      latest[id] = version;
      const restored = { ...old.criterion, version };
      logged[id] = [{ version, action: 'restore', restoredFrom: req.toVersion, savedAt: NOW + version * 1000, criterion: restored }, ...rows];
      criteria = criteria.map((c) => (c.criterion.id === id ? { ...c, criterion: restored, from: { level: 'global' as const, key: 'global' } } : c));
      return Promise.resolve({ ok: true, criterion: restored, version });
    },
    previews: [] as CriteriaPreviewRequest[],
    criteriaPreview: (req: CriteriaPreviewRequest): Promise<CriteriaPreviewResponse> => {
      api.previews.push(req);
      if (opts.failPreview !== undefined) return Promise.reject(opts.failPreview);
      return Promise.resolve(opts.preview === undefined ? PREVIEW : opts.preview(req));
    },
    saveCriterion: (req: CriteriaSaveRequest): Promise<CriteriaWriteResponse> => {
      api.saves.push(req);
      const id = req.criterion.id;
      const item = criteria.find((c) => c.criterion.id === id);
      if (item?.locked === true) return Promise.resolve({ ok: false, reason: 'locked', message: `${id} is one of the platform views: it cannot be changed.` });
      const issues = opts.refuse?.(req.criterion) ?? [];
      if (issues.length > 0) return Promise.resolve({ ok: false, reason: 'invalid', issues });
      if ((latest[id] ?? 0) !== req.fromVersion) return Promise.resolve({ ok: false, reason: 'stale', latest: latest[id] ?? 0 });
      const version = (latest[id] ?? 0) + 1;
      latest[id] = version;
      const saved = { ...req.criterion, version };
      const before = rowsOf(id) ?? (item === undefined ? [] : madeUpHistory(item.criterion, version - 1));
      logged[id] = [{ version, action: 'save', restoredFrom: null, savedAt: NOW + version * 1000, criterion: saved }, ...before];
      criteria = criteria.map((c) => (c.criterion.id === id ? { ...c, criterion: saved, from: { level: req.scope.level, key: req.scope.key }, overriddenAt: req.scope.level === 'global' ? c.overriddenAt : [{ level: req.scope.level, key: req.scope.key }] } : c));
      return Promise.resolve({ ok: true, criterion: saved, version });
    },
    resetCriterion: (req: CriteriaRemoveRequest): Promise<CriteriaWriteResponse> => {
      api.resets.push(req);
      if (opts.refuseReset !== undefined) return Promise.resolve({ ok: false, reason: 'nothing-to-do', message: opts.refuseReset });
      criteria = criteria.map((c) => (c.criterion.id === req.criterionId ? { ...c, from: 'default' as const, overriddenAt: [] } : c));
      return Promise.resolve({ ok: true });
    },
  };
  return api;
}

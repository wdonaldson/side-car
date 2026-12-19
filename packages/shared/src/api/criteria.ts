import { Type, type Static } from '@sinclair/typebox';
import { route } from './route.js';
import { API_PREFIX } from './core.js';

// ---- Criteria: views, urgency, auto-review and the rest as data (F17, ADR-0014) ----

const ScopeLevelSchema = Type.Union([Type.Literal('global'), Type.Literal('source'), Type.Literal('org'), Type.Literal('repo')]);
/** A scope as the criteria routes name it: its level and natural key (`global` and `global` for Global). */
export const CriteriaScope = Type.Object({ level: ScopeLevelSchema, key: Type.String({ minLength: 1, maxLength: 300 }) }, { additionalProperties: false });
export type CriteriaScope = Static<typeof CriteriaScope>;
/** The scope in a query string: Global when both are left out. */
export const CriteriaScopeQuery = Type.Object({ level: Type.Optional(Type.String()), key: Type.Optional(Type.String()) }, { additionalProperties: false });
export type CriteriaScopeQuery = Static<typeof CriteriaScopeQuery>;
export const CriterionQuery = Type.Object({ id: Type.String({ minLength: 1 }), level: Type.Optional(Type.String()), key: Type.Optional(Type.String()) }, { additionalProperties: false });
export type CriterionQuery = Static<typeof CriterionQuery>;

/** A criterion as the editor reads and writes it. The condition and the closed `then` are checked by the server's validator, not here. */
export const CriterionDto = Type.Object(
  {
    schemaVersion: Type.String(),
    id: Type.String({ minLength: 1, maxLength: 80 }),
    kind: Type.String(),
    version: Type.Integer({ minimum: 0 }),
    label: Type.String({ minLength: 1, maxLength: 120 }),
    description: Type.Optional(Type.String({ maxLength: 500 })),
    group: Type.Optional(Type.String({ maxLength: 60 })),
    enabled: Type.Boolean(),
    on: Type.Optional(Type.Array(Type.String())),
    params: Type.Optional(Type.Record(Type.String(), Type.Any())),
    when: Type.Any(),
    then: Type.Optional(Type.Record(Type.String(), Type.Any())),
  },
  { additionalProperties: false },
);
export type CriterionDto = Static<typeof CriterionDto>;

/** Why a criterion was refused: where, in words, and the floor that decided it when a floor did. */
export const CriteriaIssue = Type.Object({ criterionId: Type.String(), path: Type.String(), message: Type.String(), floor: Type.Optional(Type.String()) }, { additionalProperties: false });
export type CriteriaIssue = Static<typeof CriteriaIssue>;

const CriterionFrom = Type.Union([CriteriaScope, Type.Literal('default')]);

export const CriteriaItem = Type.Object(
  {
    criterion: CriterionDto,
    /** The platform views and the like: listed so "why" can be asked, never changed. */
    locked: Type.Boolean(),
    /** The nearest scope that carries the item, or `default` when only the built-in pack does. */
    from: CriterionFrom,
    /** Every scope below Global that carries its own copy of this criterion (an override of `enabled` and `params`, or a custom criterion of that scope), wherever it is in the tree. */
    overriddenAt: Type.Array(CriteriaScope),
    /** Why a stored criterion that no longer validates was returned off. */
    issues: Type.Array(CriteriaIssue),
    /** When it last matched a PR (or was first judged, if it never has), set only when that is 30 days ago or more: the editor says it matches nothing. Left out when unknown. */
    matchesNothingSince: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  { additionalProperties: false },
);
export type CriteriaItem = Static<typeof CriteriaItem>;

export const CriteriaListResponse = Type.Object(
  {
    scope: CriteriaScope,
    criteria: Type.Array(CriteriaItem),
    /** How many criteria this scope stores itself below Global (always 0 at Global): the number F11's Settings tree shows beside the scope. */
    overrideCount: Type.Integer({ minimum: 0 }),
    /** Every scope below Global that stores at least one criterion, with the count, so the tree can show them all from one read. */
    overrideScopes: Type.Array(Type.Object({ level: ScopeLevelSchema, key: Type.String({ minLength: 1, maxLength: 300 }), count: Type.Integer({ minimum: 1 }) }, { additionalProperties: false })),
  },
  { additionalProperties: false },
);
export type CriteriaListResponse = Static<typeof CriteriaListResponse>;

/** One criterion at a scope, with each layer's value (the built-in and each scope that overrides it), nearest first. */
export const CriterionDetailResponse = Type.Object(
  { item: CriteriaItem, layers: Type.Array(Type.Object({ from: CriterionFrom, criterion: CriterionDto }, { additionalProperties: false })), latestVersion: Type.Integer({ minimum: 0 }) },
  { additionalProperties: false },
);
export type CriterionDetailResponse = Static<typeof CriterionDetailResponse>;

export const CriteriaSaveRequest = Type.Object({ criterion: CriterionDto, scope: CriteriaScope, fromVersion: Type.Integer({ minimum: 0 }) }, { additionalProperties: false });
export const CriteriaRestoreRequest = Type.Object({ criterionId: Type.String({ minLength: 1 }), scope: CriteriaScope, toVersion: Type.Integer({ minimum: 1 }), fromVersion: Type.Integer({ minimum: 0 }) }, { additionalProperties: false });
export const CriteriaCopyRequest = Type.Object({ criterionId: Type.String({ minLength: 1 }), scope: CriteriaScope, label: Type.String({ minLength: 1, maxLength: 120 }) }, { additionalProperties: false });
export const CriteriaDisableRequest = Type.Object({ criterionId: Type.String({ minLength: 1 }), scope: CriteriaScope, fromVersion: Type.Integer({ minimum: 0 }) }, { additionalProperties: false });
export const CriteriaRemoveRequest = Type.Object({ criterionId: Type.String({ minLength: 1 }), scope: CriteriaScope }, { additionalProperties: false });
export type CriteriaSaveRequest = Static<typeof CriteriaSaveRequest>;
export type CriteriaRestoreRequest = Static<typeof CriteriaRestoreRequest>;
export type CriteriaCopyRequest = Static<typeof CriteriaCopyRequest>;
export type CriteriaDisableRequest = Static<typeof CriteriaDisableRequest>;
export type CriteriaRemoveRequest = Static<typeof CriteriaRemoveRequest>;

/** What a write answers: the new version, or why not. A refusal is a normal answer (200), not an error: the editor shows it. */
export const CriteriaWriteResponse = Type.Union([
  Type.Object({ ok: Type.Literal(true), criterion: Type.Optional(CriterionDto), version: Type.Optional(Type.Integer({ minimum: 1 })) }, { additionalProperties: false }),
  Type.Object({ ok: Type.Literal(false), reason: Type.Literal('invalid'), issues: Type.Array(CriteriaIssue) }, { additionalProperties: false }),
  Type.Object({ ok: Type.Literal(false), reason: Type.Literal('stale'), latest: Type.Integer({ minimum: 0 }) }, { additionalProperties: false }),
  Type.Object({ ok: Type.Literal(false), reason: Type.Union(['locked', 'not-found', 'not-allowed', 'limit', 'nothing-to-do'].map((r) => Type.Literal(r))), message: Type.String() }, { additionalProperties: false }),
]);
export type CriteriaWriteResponse = Static<typeof CriteriaWriteResponse>;

const PrKeyText = Type.String({ minLength: 1, maxLength: 300 });
/** A verdict as text, so an unknown is its own word and never reads as false. */
const TriText = Type.Union([Type.Literal('true'), Type.Literal('false'), Type.Literal('unknown')]);
/** One node of an explanation, flattened: how deep it sits, its verdict and what it says (a fact's label and the PR's value, as text, never markup). */
export const CriteriaTraceLine = Type.Object(
  { depth: Type.Integer({ minimum: 0, maximum: 12 }), result: TriText, text: Type.String({ maxLength: 400 }), floor: Type.Optional(Type.String({ maxLength: 60 })) },
  { additionalProperties: false },
);
export type CriteriaTraceLine = Static<typeof CriteriaTraceLine>;

/** A draft criterion judged over the queue's current PRs, before it is saved. Nothing is written. */
export const CriteriaPreviewRequest = Type.Object({ criterion: CriterionDto, scope: Type.Optional(CriteriaScope) }, { additionalProperties: false });
export type CriteriaPreviewRequest = Static<typeof CriteriaPreviewRequest>;
export const CRITERIA_PREVIEW_LIST = 50;
export const CriteriaPreviewPr = Type.Object(
  {
    prKey: PrKeyText,
    repo: Type.String({ maxLength: 300 }),
    number: Type.Integer({ minimum: 0 }),
    title: Type.String({ maxLength: 300 }),
    /** What the draft says of this PR. */
    now: TriText,
    /** What the criterion in force says of it; `none` when there is no such criterion yet (a new one). */
    before: Type.Union([TriText, Type.Literal('none')]),
    trace: Type.Array(CriteriaTraceLine, { maxItems: 80 }),
  },
  { additionalProperties: false },
);
export type CriteriaPreviewPr = Static<typeof CriteriaPreviewPr>;
export const CriteriaPreviewResponse = Type.Union([
  Type.Object(
    {
      ok: Type.Literal(true),
      /** How many PRs were judged (the queue's open PRs). */
      considered: Type.Integer({ minimum: 0 }),
      /** How many the criterion in force matches, and how many the draft matches. */
      was: Type.Integer({ minimum: 0 }),
      matching: Type.Integer({ minimum: 0 }),
      /** How many the draft could not judge: left out, and said so, never counted as a miss. */
      unknown: Type.Integer({ minimum: 0 }),
      joins: Type.Array(CriteriaPreviewPr, { maxItems: CRITERIA_PREVIEW_LIST }),
      leaves: Type.Array(CriteriaPreviewPr, { maxItems: CRITERIA_PREVIEW_LIST }),
      /** The lists are cut at `CRITERIA_PREVIEW_LIST`; these say how many there are. */
      joined: Type.Integer({ minimum: 0 }),
      left: Type.Integer({ minimum: 0 }),
    },
    { additionalProperties: false },
  ),
  Type.Object({ ok: Type.Literal(false), reason: Type.Literal('invalid'), issues: Type.Array(CriteriaIssue) }, { additionalProperties: false }),
]);
export type CriteriaPreviewResponse = Static<typeof CriteriaPreviewResponse>;

/** Why a PR is in a criterion's results or not: the criterion in force at a scope judged over one PR. */
export const CriteriaExplainQuery = Type.Object({ id: Type.String({ minLength: 1 }), prKey: PrKeyText, level: Type.Optional(Type.String()), key: Type.Optional(Type.String()) }, { additionalProperties: false });
export type CriteriaExplainQuery = Static<typeof CriteriaExplainQuery>;
export const CriteriaExplainResponse = Type.Object(
  { criterionId: Type.String(), version: Type.Integer({ minimum: 0 }), scope: CriteriaScope, prKey: PrKeyText, result: TriText, trace: Type.Array(CriteriaTraceLine, { maxItems: 80 }) },
  { additionalProperties: false },
);
export type CriteriaExplainResponse = Static<typeof CriteriaExplainResponse>;

export const CriteriaVersionsResponse = Type.Object(
  {
    versions: Type.Array(
      Type.Object(
        { version: Type.Integer({ minimum: 1 }), action: Type.String(), restoredFrom: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]), savedAt: Type.Number(), criterion: CriterionDto },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type CriteriaVersionsResponse = Static<typeof CriteriaVersionsResponse>;

/** One fact the editor can offer, from the catalogue; `available` is false while no provider fills it yet. */
export const CriteriaFact = Type.Object(
  {
    id: Type.String(), type: Type.String(), label: Type.String(), description: Type.String(), example: Type.Any(), origin: Type.String(), stratum: Type.Integer(),
    enumValues: Type.Optional(Type.Array(Type.String())), unit: Type.Optional(Type.String()), perFile: Type.Optional(Type.Boolean()), deprecated: Type.Optional(Type.String()),
    platforms: Type.Array(Type.String()), viewerRelative: Type.Boolean(), available: Type.Boolean(),
    /** The section that owns (fills) the fact, shown in the editor's picker. */
    section: Type.String(),
  },
  { additionalProperties: false },
);
export type CriteriaFact = Static<typeof CriteriaFact>;
export const CriteriaFactsResponse = Type.Object({ catalogVersion: Type.String(), operators: Type.Array(Type.Object({ op: Type.String(), appliesTo: Type.Array(Type.String()), template: Type.String() }, { additionalProperties: false })), facts: Type.Array(CriteriaFact) }, { additionalProperties: false });
export type CriteriaFactsResponse = Static<typeof CriteriaFactsResponse>;

export const CriteriaFloorsResponse = Type.Object({ floors: Type.Array(Type.Object({ id: Type.String(), kind: Type.Optional(Type.String()), text: Type.String() }, { additionalProperties: false })) }, { additionalProperties: false });
export type CriteriaFloorsResponse = Static<typeof CriteriaFloorsResponse>;

/** The enabled `view` criteria at a scope, in order: what the queue's sidebar and Focus filters list. */
export const CriteriaViewsResponse = Type.Object(
  { views: Type.Array(Type.Object({ id: Type.String(), label: Type.String(), group: Type.Optional(Type.String()), section: Type.String(), order: Type.Optional(Type.Integer()), version: Type.Integer() }, { additionalProperties: false })) },
  { additionalProperties: false },
);
export type CriteriaViewsResponse = Static<typeof CriteriaViewsResponse>;

/** What `invalidate` says about criteria: read the criteria, the views and the queue's counts again. */
export const LIVE_KEY_CRITERIA = 'criteria';

/** The routes of this section (ADR-0025): `api.ts` merges every section's. */
export const criteriaRoutes = {
  criteria: route('GET', `${API_PREFIX}/criteria`, undefined, CriteriaListResponse, CriteriaScopeQuery),
  criterion: route('GET', `${API_PREFIX}/criteria/item`, undefined, CriterionDetailResponse, CriterionQuery),
  criterionVersions: route('GET', `${API_PREFIX}/criteria/versions`, undefined, CriteriaVersionsResponse, CriterionQuery),
  saveCriterion: route('POST', `${API_PREFIX}/criteria/save`, CriteriaSaveRequest, CriteriaWriteResponse),
  copyCriterion: route('POST', `${API_PREFIX}/criteria/copy`, CriteriaCopyRequest, CriteriaWriteResponse),
  disableCriterion: route('POST', `${API_PREFIX}/criteria/disable`, CriteriaDisableRequest, CriteriaWriteResponse),
  deleteCriterion: route('POST', `${API_PREFIX}/criteria/delete`, CriteriaRemoveRequest, CriteriaWriteResponse),
  resetCriterion: route('POST', `${API_PREFIX}/criteria/reset`, CriteriaRemoveRequest, CriteriaWriteResponse),
  restoreCriterion: route('POST', `${API_PREFIX}/criteria/restore`, CriteriaRestoreRequest, CriteriaWriteResponse),
  criteriaPreview: route('POST', `${API_PREFIX}/criteria/preview`, CriteriaPreviewRequest, CriteriaPreviewResponse),
  criteriaExplain: route('GET', `${API_PREFIX}/criteria/explain`, undefined, CriteriaExplainResponse, CriteriaExplainQuery),
  criteriaFacts: route('GET', `${API_PREFIX}/criteria/facts`, undefined, CriteriaFactsResponse),
  criteriaFloors: route('GET', `${API_PREFIX}/criteria/floors`, undefined, CriteriaFloorsResponse),
  criteriaViews: route('GET', `${API_PREFIX}/criteria/views`, undefined, CriteriaViewsResponse, CriteriaScopeQuery),
} as const;

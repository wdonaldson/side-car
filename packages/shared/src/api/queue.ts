import { Type, type Static, type TLiteral, type TSchema } from '@sinclair/typebox';
import { route } from './route.js';
import { API_PREFIX } from './core.js';
import { Digits, HISTORY_SOURCES } from './history.js';

// ---- Full queue (F02 US1 to US3) ----

/** The views of the queue, in the order the left column lists them (the walkthrough's: My queue, Attention, Sources). */
export const QUEUE_VIEW_IDS = ['mine', 'raised', 'convo', 'team', 'authored', 'fast', 'stale', 'unowned', 'big', 'ready', 'gh', 'ado', 'agent', 'all'] as const;
/**
 * The short ids stay as aliases of the built-in view criteria, so every deep link keeps working (F17 plan D6).
 * A view is a criterion of kind `view`: a custom view has an id the code did not know, so a view id is a string.
 */
export const QUEUE_VIEW_ALIASES = {
  mine: 'view.waiting-on-me',
  raised: 'view.raised-by-auto-review',
  convo: 'view.replies-waiting-on-me',
  team: 'view.my-teams',
  authored: 'view.my-prs-needing-action',
  fast: 'view.low-risk-fast-path',
  stale: 'view.past-p75-wait',
  unowned: 'view.unowned-agent-prs',
  big: 'view.over-size-budget',
  ready: 'view.ready-to-merge',
  gh: 'view.github',
  ado: 'view.azure-devops',
  agent: 'view.agent-authored',
  all: 'view.all-open',
} as const satisfies Record<(typeof QUEUE_VIEW_IDS)[number], string>;
/** A built-in view's short id (`mine`), or a custom view's criterion id (`view.custom.reviews-for-api`). */
export type QueueViewId = string;
export const VIEW_ID_PATTERN = '^[a-z][a-z0-9-]*(\\.[a-z0-9][a-z0-9-]*)*$';
export const QueueViewIdSchema = Type.String({ pattern: VIEW_ID_PATTERN, maxLength: 100 });
export const QUEUE_VIEW_GROUPS = ['My queue', 'Attention', 'Sources'] as const;

/** One view of the left column: what it is called, what it holds, and how many PRs it holds right now. */
export const QueueViewInfo = Type.Object(
  {
    id: QueueViewIdSchema,
    label: Type.String(),
    group: Type.Union(QUEUE_VIEW_GROUPS.map((g) => Type.Literal(g))),
    hint: Type.String(),
    count: Type.Integer({ minimum: 0 }),
    /** The criterion that decides this view and the version of it in force: the header names both and links to it (F17 T018). */
    criterionId: Type.String({ minLength: 1 }),
    version: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);
export type QueueViewInfo = Static<typeof QueueViewInfo>;

export const QUEUE_RISKS = ['high', 'medium', 'low'] as const;
/**
 * `none`: nothing is required of the PR's checks, which is not the same as passing. `unknown`: the rules for the branch could not be read, so what
 * is required is not known (F05): never shown as passing, never scored.
 */
export const QUEUE_CHECKS = ['pass', 'fail', 'running', 'none', 'unknown'] as const;

/**
 * A fact the app does not have yet, said so (F02 plan D5a): never guessed, never zero, never a good state, and never scored.
 * The screen shows it as "unknown".
 */
export const UNKNOWN = 'unknown' as const;
export const OrUnknown = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Literal(UNKNOWN)]);

const READINESS_LINES = ['checks', 'approvals', 'threads', 'conflicts', 'owner', 'workItem', 'draft', 'upToDate'] as const;
export const READINESS_CAUSES = ['rules-unreadable', 'rules-not-read', 'not-computed', 'not-provided', 'owner-not-known', 'not-cached', 'checks-truncated'] as const;
/** The words shown for why a line is not known, on the server's text and in the checklist (one list, so they cannot differ). */
export const READINESS_CAUSE_TEXT: Readonly<Record<(typeof READINESS_CAUSES)[number], string>> = {
  'rules-unreadable': "the token cannot read this repository's branch rules",
  'rules-not-read': 'merge rules not read yet',
  'not-computed': 'the platform has not worked this out yet',
  'not-provided': 'the platform does not say',
  'owner-not-known': 'accountable human not known yet',
  'not-cached': 'this PR has not been fully read yet',
  'checks-truncated': 'not all checks were read',
};
const lit = <const T extends readonly string[]>(values: T) => Type.Union(values.map((v) => Type.Literal(v)) as unknown as TLiteral<T[number]>[]);

/** One line of a PR's merge readiness: what the platform's merge box would show, worked out once on the server (F05, plan P1). */
export const QueueReadinessLine = Type.Object(
  {
    id: lit(READINESS_LINES),
    state: lit(['met', 'not-met', 'waiting', 'unknown'] as const),
    /** A platform requirement makes this line count toward ready. */
    gates: Type.Boolean(),
    /** Short words built from counts and fixed phrases; never PR text. */
    text: Type.String(),
    cause: Type.Optional(lit(READINESS_CAUSES)),
    /** Each check by name (text, at most 120 characters); required is true, false or unknown. */
    checks: Type.Optional(Type.Array(Type.Object({ name: Type.String(), state: lit(['pending', 'success', 'failure', 'neutral', 'skipped'] as const), required: OrUnknown(Type.Boolean()) }, { additionalProperties: false }))),
    reviewers: Type.Optional(Type.Array(Type.Object({ name: Type.String(), kind: lit(['account', 'team', 'group'] as const), state: lit(['approved', 'waiting', 'changes-requested'] as const) }, { additionalProperties: false }))),
    counts: Type.Optional(Type.Object({ have: Type.Integer({ minimum: 0 }), need: OrUnknown(Type.Integer({ minimum: 0 })) }, { additionalProperties: false })),
    /** On the threads line: how many are unresolved. */
    open: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  { additionalProperties: false },
);
export type QueueReadinessLine = Static<typeof QueueReadinessLine>;

export const QueueReadiness = Type.Object(
  {
    state: lit(['ready', 'not-ready', 'unknown'] as const),
    lines: Type.Array(QueueReadinessLine),
    /** The gating lines that are not met or still waiting, in order. */
    blockers: Type.Array(lit(READINESS_LINES)),
    unknownBecause: Type.Array(Type.Object({ line: lit(READINESS_LINES), cause: lit(READINESS_CAUSES) }, { additionalProperties: false })),
  },
  { additionalProperties: false },
);
export type QueueReadiness = Static<typeof QueueReadiness>;

/** Who wrote the PR, as the provenance facts say. An agent PR names the human directing it, or none (no owner). */
export const QueueAuthor = Type.Union([
  Type.Object({ kind: Type.Literal('human'), name: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
  Type.Object(
    {
      kind: Type.Literal('agent'),
      agent: Type.String({ minLength: 1 }),
      directedBy: Type.Optional(Type.String({ minLength: 1 })),
      /** The platform says a bot wrote it but the app does not know who directs it yet: not the same as "no owner". */
      ownerUnknown: Type.Optional(Type.Boolean()),
    },
    { additionalProperties: false },
  ),
  /** An automation account the detectors name as a bot (a dependency updater): it has no accountable human by design. */
  Type.Object({ kind: Type.Literal('bot'), name: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
  /** Whether a person, an agent or a bot wrote it is not known: a detector could not be judged. Never shown as a person. */
  Type.Object({ kind: Type.Literal('unknown'), name: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
]);
export type QueueAuthor = Static<typeof QueueAuthor>;

/**
 * The AI state, never summarised as "clean" (principle II): findings with their counts, no findings (which says nothing
 * about the PR being safe), not run, or skipped with the reason. AI may raise a PR's priority, never lower its risk.
 */
export const QueueAi = Type.Union([
  Type.Object(
    {
      state: Type.Literal('findings'),
      high: Type.Integer({ minimum: 0 }),
      medium: Type.Integer({ minimum: 0 }),
      low: Type.Integer({ minimum: 0 }),
      /** Raised by an auto-review rule. */
      raised: Type.Boolean(),
      model: Type.Optional(Type.String()),
      /** When the review ran, UTC ms. */
      ranAt: Type.Optional(Type.Number()),
    },
    { additionalProperties: false },
  ),
  Type.Object({ state: Type.Literal('none'), model: Type.Optional(Type.String()), ranAt: Type.Optional(Type.Number()) }, { additionalProperties: false }),
  Type.Object({ state: Type.Literal('not-run') }, { additionalProperties: false }),
  Type.Object({ state: Type.Literal('skipped'), reason: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
]);
export type QueueAi = Static<typeof QueueAi>;

/** One signal of the score and the points it gave (negative for a penalty). The points of all factors sum to the score. */
export const QueueFactor = Type.Object({ label: Type.String({ minLength: 1 }), points: Type.Integer() }, { additionalProperties: false });
export type QueueFactor = Static<typeof QueueFactor>;

/** A PR waiting in the queue, with everything a row and the details need. The ranking is the service's: the web only shows it. */
export const QueueItem = Type.Object(
  {
    prKey: Type.String({ minLength: 1 }),
    source: Type.Union(HISTORY_SOURCES.map((s) => Type.Literal(s))),
    /** GitHub organisation or Azure DevOps project. */
    org: Type.String({ minLength: 1 }),
    /** Display name `org/repo` or `project/repo`. */
    repo: Type.String({ minLength: 1 }),
    number: Type.Integer({ minimum: 1 }),
    title: Type.String({ minLength: 1 }),
    url: Type.String({ minLength: 1 }),
    author: QueueAuthor,
    /** How long it has waited on this reviewer, in hours. */
    waitHours: Type.Number({ minimum: 0 }),
    /** The team's p75 pickup time, in hours, and whether it is the team's own or the Global default (a new team has none yet). */
    p75Hours: Type.Number({ minimum: 0 }),
    p75From: Type.Union([Type.Literal('team'), Type.Literal('default')]),
    team: Type.Optional(Type.String()),
    size: Type.Object(
      // Changed lines are unknown when the platform gives none (Azure DevOps): the files are then all the size there is.
      { added: OrUnknown(Type.Integer({ minimum: 0 })), deleted: OrUnknown(Type.Integer({ minimum: 0 })), files: Type.Integer({ minimum: 0 }), budget: Type.Integer({ minimum: 1 }) },
      { additionalProperties: false },
    ),
    risk: OrUnknown(Type.Union(QUEUE_RISKS.map((r) => Type.Literal(r)))),
    /** What decided the risk tier (a path rule, a content check), as one line: the rule, and the path when one matched. */
    riskFrom: Type.String(),
    /** The name of the rule that set the tier (F04 T016); absent when the tier is unknown. */
    riskRule: Type.Optional(Type.String()),
    /** The changed path that matched the rule; absent when the rule matched on content, not on a path, or the tier is unknown. */
    riskPath: Type.Optional(Type.String()),
    ai: QueueAi,
    checks: Type.Union(QUEUE_CHECKS.map((c) => Type.Literal(c))),
    approvals: Type.Object({ have: Type.Integer({ minimum: 0 }), need: OrUnknown(Type.Integer({ minimum: 0 })) }, { additionalProperties: false }),
    openThreads: Type.Integer({ minimum: 0 }),
    conflict: OrUnknown(Type.Boolean()),
    /** The merge readiness these four fields are read from. Absent on a row the server has not worked it out for: shown as not known, never as ready. */
    readiness: Type.Optional(QueueReadiness),
    /** Commits pushed since this reviewer last reviewed. */
    newCommits: OrUnknown(Type.Integer({ minimum: 0 })),
    /** Replies in threads waiting on this reviewer. */
    repliesWaiting: OrUnknown(Type.Integer({ minimum: 0 })),
    stack: Type.Optional(Type.Object({ position: Type.Integer({ minimum: 1 }), of: Type.Integer({ minimum: 1 }), name: Type.String() }, { additionalProperties: false })),
    workItem: Type.Optional(Type.String()),
    summary: Type.Optional(Type.String()),
    /** Still a draft: listed only when "Show draft PRs" is on, labelled, and never in Ready to merge or the fast path (AC-F02-1.5). Absent means not a draft. */
    draft: Type.Optional(Type.Boolean()),
    /** The score and its signals; the points sum to the score (AC-F02-2.1). */
    score: Type.Integer(),
    factors: Type.Array(QueueFactor),
  },
  { additionalProperties: false },
);
export type QueueItem = Static<typeof QueueItem>;

export const QueueQuery = Type.Object(
  {
    /** Default: Waiting on me. */
    view: Type.Optional(QueueViewIdSchema),
    /** Words in the title, repo, author, number, work item or cached comments; every word must appear, any case. A search covers every open PR, whatever the view. */
    q: Type.Optional(Type.String({ minLength: 1 })),
    source: Type.Optional(Type.Union(HISTORY_SOURCES.map((s) => Type.Literal(s)))),
    risk: Type.Optional(Type.Union(QUEUE_RISKS.map((r) => Type.Literal(r)))),
    author: Type.Optional(Type.Union([Type.Literal('human'), Type.Literal('agent')])),
    limit: Type.Optional(Digits),
    offset: Type.Optional(Digits),
  },
  { additionalProperties: false },
);
export type QueueQuery = Static<typeof QueueQuery>;

export const QueueResponse = Type.Object(
  {
    view: QueueViewIdSchema,
    /** The PRs of the view that match the filters, best first: score, then the longer wait, then the lower number. */
    items: Type.Array(QueueItem),
    /** How many match, before paging. */
    total: Type.Integer({ minimum: 0 }),
    /** Every view with its own count, whatever the filters. The count is the number of rows the view shows unfiltered. */
    views: Type.Array(QueueViewInfo),
    /** Open PRs in all, whatever the view and filters: zero means nothing is connected or nothing waits. Drafts are counted only when they are shown. */
    all: Type.Integer({ minimum: 0 }),
    /** Drafts left out because "Show draft PRs" is off; none are counted anywhere else (AC-F02-1.5). */
    hiddenDrafts: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type QueueResponse = Static<typeof QueueResponse>;

/** The queue's one setting for now: whether drafts are listed (`ranking.showDrafts`, off by default; AC-F02-1.5). */
export const QueueSettings = Type.Object({ showDrafts: Type.Boolean() }, { additionalProperties: false });
export type QueueSettings = Static<typeof QueueSettings>;

/** The routes of this section (ADR-0025): `api.ts` merges every section's. */
export const queueRoutes = {
  queue: route('GET', `${API_PREFIX}/queue`, undefined, QueueResponse, QueueQuery),
  queueSettings: route('GET', `${API_PREFIX}/queue/settings`, undefined, QueueSettings),
  setQueueSettings: route('POST', `${API_PREFIX}/queue/settings`, QueueSettings, QueueSettings),
} as const;

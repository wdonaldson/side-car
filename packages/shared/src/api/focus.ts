import { Type, type Static } from '@sinclair/typebox';
import { route } from './route.js';
import { API_PREFIX } from './core.js';
import { HISTORY_SOURCES } from './history.js';
import { OrUnknown, QUEUE_RISKS, QueueAi, QueueAuthor, QueueFactor } from './queue.js';

// ---- Focus (F03, ADR-0014): what needs the user now ----
// The list is derived on read; nothing here is stored. Every text field has a fixed maximum and is shown as text, never markup,
// because PR titles, comments and findings are hostile input. A fact the cache does not hold is the literal `unknown`
// (the queue's convention, F02 plan D5a), never a default of 0, false or a good state (F03 FR-021).

/** What `invalidate` says about Focus: read the list and the count again. */
export const LIVE_KEY_FOCUS = 'focus';

/** The five reasons, in the order of the tiles above Other. A sixth is a new registration, not a setting. */
export const FOCUS_REASON_IDS = ['requested', 'raised', 'owner', 'mentioned', 'yours'] as const;
export type FocusReasonId = (typeof FOCUS_REASON_IDS)[number];
export const FocusReasonIdSchema = Type.Union(FOCUS_REASON_IDS.map((r) => Type.Literal(r)));
export const FOCUS_LEVELS = ['now', 'today', 'soon'] as const;
export const FocusLevel = Type.Union(FOCUS_LEVELS.map((l) => Type.Literal(l)));

/** The largest excerpt of a comment or finding a card carries, in characters. */
export const FOCUS_EXCERPT_MAX = 280;
const Name = Type.String({ minLength: 1, maxLength: 120 });
const Excerpt = Type.String({ maxLength: FOCUS_EXCERPT_MAX });
const Hours = Type.Number({ minimum: 0 });
const Count = Type.Integer({ minimum: 0 });
const PrKeyText = Type.String({ minLength: 1, maxLength: 300 });

/**
 * What a card offers for a reason. `disabled` is the reason an action cannot be used yet ("arrives with replying"): the web shows
 * it in the shell's disabled-with-reason convention (spec question 7). There is no `approve`: a card offers Review (AC-F03-6.1).
 */
export const FOCUS_ACTION_KINDS = ['review', 'open', 'reply', 'merge', 'auto-merge', 'rerun-checks', 'nudge'] as const;
export const FocusAction = Type.Object(
  { kind: Type.Union(FOCUS_ACTION_KINDS.map((k) => Type.Literal(k))), label: Name, disabled: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })) },
  { additionalProperties: false },
);
export type FocusAction = Static<typeof FocusAction>;
const focusActions = Type.Array(FocusAction, { maxItems: 8 });

/** The block a reason adds to a card (plan D4). Text only. A part the app cannot tell yet is the literal `unknown`, never a guess. */
export const FocusReasonEntry = Type.Union([
  Type.Object(
    {
      reason: Type.Literal('requested'),
      criterionId: Name,
      tag: Name,
      actions: focusActions,
      detail: Type.Object({ by: OrUnknown(Name), at: OrUnknown(Type.Number()), via: Type.Optional(Name) }, { additionalProperties: false }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      reason: Type.Literal('raised'),
      criterionId: Name,
      tag: Name,
      actions: focusActions,
      detail: Type.Object(
        {
          severity: Type.Union([Type.Literal('high'), Type.Literal('medium'), Type.Literal('low')]),
          file: Type.String({ maxLength: 300 }),
          line: Type.Optional(Type.Integer({ minimum: 1 })),
          /** The finding's own words: an excerpt, shown under "AI suggestion, may be wrong". */
          text: Excerpt,
          model: OrUnknown(Name),
          ageHours: OrUnknown(Hours),
          more: Count,
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      reason: Type.Literal('owner'),
      criterionId: Name,
      tag: Name,
      actions: focusActions,
      detail: Type.Object(
        { rule: Name, pattern: Type.String({ maxLength: 300 }), via: Type.Union([Type.Literal('codeowners'), Type.Literal('path-policy')]), ownedFiles: OrUnknown(Count) },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      reason: Type.Literal('mentioned'),
      criterionId: Name,
      tag: Name,
      actions: focusActions,
      detail: Type.Object({ excerpt: Excerpt, author: OrUnknown(Name), ageHours: OrUnknown(Hours), location: OrUnknown(Type.String({ maxLength: 300 })), threadId: Type.String({ minLength: 1, maxLength: 200 }) }, { additionalProperties: false }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      reason: Type.Literal('yours'),
      criterionId: Name,
      tag: Name,
      actions: focusActions,
      detail: Type.Object(
        {
          needs: Type.Array(Type.Object({ criterionId: Name, label: Name }, { additionalProperties: false }), { maxItems: 10 }),
          waiting: Type.Array(Type.Object({ author: Name, excerpt: Excerpt }, { additionalProperties: false }), { maxItems: 2 }),
          canMerge: OrUnknown(Type.Boolean()),
          autoMergeOn: OrUnknown(Type.Boolean()),
          /** The platform's own word: Merge or Complete, Auto-merge or Auto-complete. */
          platformWord: Name,
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
]);
export type FocusReasonEntry = Static<typeof FocusReasonEntry>;

/** An urgency criterion a PR meets. `value` is what made it so ("3 days"), as text. */
export const FocusUrgency = Type.Object({ criterionId: Name, label: Name, level: FocusLevel, value: Type.Optional(Type.String({ maxLength: 120 })) }, { additionalProperties: false });
export type FocusUrgency = Static<typeof FocusUrgency>;

/** The AI state of a card: exactly one of six, never "clean". */
export const FocusAi = Type.Union([
  QueueAi,
  Type.Object({ state: Type.Literal('queued') }, { additionalProperties: false }),
  Type.Object({ state: Type.Literal('reviewing') }, { additionalProperties: false }),
]);
export type FocusAi = Static<typeof FocusAi>;

const focusCardFields = {
  prKey: PrKeyText,
  source: Type.Union(HISTORY_SOURCES.map((s) => Type.Literal(s))),
  org: Name,
  repo: Type.String({ minLength: 1, maxLength: 240 }),
  number: Type.Integer({ minimum: 1 }),
  title: Type.String({ minLength: 1, maxLength: 500 }),
  url: Type.String({ minLength: 1, maxLength: 2000 }),
  author: QueueAuthor,
  /** Shown with a "Draft" tag, and never ready to merge, only while the queue's "Show draft PRs" is on. */
  draft: Type.Boolean(),
  score: Type.Integer(),
  waitHours: Hours,
  risk: OrUnknown(Type.Union(QUEUE_RISKS.map((r) => Type.Literal(r)))),
  conflict: OrUnknown(Type.Boolean()),
  newCommits: OrUnknown(Count),
  repliesWaiting: OrUnknown(Count),
  approvalsNeeded: OrUnknown(Count),
  ai: FocusAi,
  reasons: Type.Array(FocusReasonEntry, { maxItems: 5 }),
};

/** A PR on the Focus screen. */
export const FocusCard = Type.Object({ ...focusCardFields, urgency: Type.Array(FocusUrgency, { maxItems: 20 }), hiddenUntil: Type.Optional(Type.Number()) }, { additionalProperties: false });
export type FocusCard = Static<typeof FocusCard>;

/** A Critical row: a PR meeting at least one urgency criterion, or a system problem (an expiring credential). */
export const CriticalItem = Type.Union([
  Type.Object({ kind: Type.Literal('pr'), ...focusCardFields, urgency: Type.Array(FocusUrgency, { minItems: 1, maxItems: 20 }) }, { additionalProperties: false }),
  Type.Object(
    { kind: Type.Literal('system'), alertId: Name, label: Type.String({ minLength: 1, maxLength: 240 }), level: FocusLevel, link: Type.String({ minLength: 1, maxLength: 300 }) },
    { additionalProperties: false },
  ),
]);
export type CriticalItem = Static<typeof CriticalItem>;

export const FocusFollowUp = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    prKey: Type.Optional(PrKeyText),
    note: Type.String({ minLength: 1, maxLength: 200 }),
    dueAt: Type.Optional(Type.Number()),
    origin: Type.Union([Type.Literal('remind-me'), Type.Literal('not-me')]),
    createdAt: Type.Number(),
  },
  { additionalProperties: false },
);
export type FocusFollowUp = Static<typeof FocusFollowUp>;

export const FocusResponse = Type.Object(
  {
    critical: Type.Array(CriticalItem),
    /** PRs by others by score, then the user's own. A PR in Critical is not here. */
    other: Type.Array(FocusCard),
    /** One tile per reason, counting Other only. */
    tiles: Type.Array(Type.Object({ reason: FocusReasonIdSchema, count: Count }, { additionalProperties: false }), { maxItems: 5 }),
    /** PRs a reason could not match because a fact it needs is unknown, and why: the tile's hint and the Why popover say so. */
    leftOut: Type.Array(Type.Object({ reason: FocusReasonIdSchema, count: Type.Integer({ minimum: 1 }), because: Type.String({ minLength: 1, maxLength: 200 }) }, { additionalProperties: false })),
    /** Drafts the queue hides while "Show draft PRs" is off: counted, never listed. */
    hiddenDrafts: Count,
    /** Critical plus Other. Requests held while away are in neither. */
    count: Count,
    /** Critical holds more than `focus.criticalWarnAt`. */
    warn: Type.Boolean(),
    /** The reason filter in force, if any. */
    ff: Type.Optional(FocusReasonIdSchema),
    slots: Type.Object({ used: Count, cap: Type.Integer({ minimum: 1 }) }, { additionalProperties: false }),
    away: Type.Optional(
      Type.Object({ until: Type.Number(), backup: Type.Object({ id: Name, name: Name }, { additionalProperties: false }), held: Type.Array(FocusCard) }, { additionalProperties: false }),
    ),
    followUps: Type.Array(FocusFollowUp),
    asOf: Type.Number(),
  },
  { additionalProperties: false },
);
export type FocusResponse = Static<typeof FocusResponse>;

export const FocusQuery = Type.Object({ ff: Type.Optional(FocusReasonIdSchema) }, { additionalProperties: false });
export type FocusQuery = Static<typeof FocusQuery>;

/** The number on the top nav's Focus tab. The same number as `FocusResponse.count`, from one route. */
export const FocusCountResponse = Type.Object({ count: Count }, { additionalProperties: false });
export type FocusCountResponse = Static<typeof FocusCountResponse>;

export const FocusWhyQuery = Type.Object({ prKey: PrKeyText }, { additionalProperties: false });
export type FocusWhyQuery = Static<typeof FocusWhyQuery>;

/** One criterion's evaluation, flattened: each line is a node of the trace, with how deep it sits. */
export const FocusTraceLine = Type.Object(
  { depth: Type.Integer({ minimum: 0, maximum: 8 }), result: Type.Union([Type.Literal('true'), Type.Literal('false'), Type.Literal('unknown')]), text: Type.String({ maxLength: 400 }) },
  { additionalProperties: false },
);
const whyCriterion = { criterionId: Name, label: Name, trace: Type.Array(FocusTraceLine, { maxItems: 80 }) };

/** "Why is this here?": every reason and urgency criterion that applies with its trace, the top signals, and where each setting came from. */
export const FocusWhyResponse = Type.Object(
  {
    prKey: PrKeyText,
    reasons: Type.Array(Type.Object({ reason: FocusReasonIdSchema, ...whyCriterion }, { additionalProperties: false })),
    urgency: Type.Array(Type.Object({ level: FocusLevel, ...whyCriterion }, { additionalProperties: false })),
    /** The facts that were unknown, and so left this PR out of a reason, with the cause. */
    unknown: Type.Array(Type.Object({ fact: Name, because: Type.String({ minLength: 1, maxLength: 200 }) }, { additionalProperties: false })),
    signals: Type.Array(QueueFactor, { maxItems: 3 }),
    settings: Type.Array(Type.Object({ key: Name, value: Type.Union([Type.String({ maxLength: 120 }), Type.Number(), Type.Boolean()]), from: Type.String({ minLength: 1, maxLength: 120 }) }, { additionalProperties: false })),
  },
  { additionalProperties: false },
);
export type FocusWhyResponse = Static<typeof FocusWhyResponse>;

// Local state. None of these calls a platform (FR-015); a hand-off, decline, reply or merge is an `actions` route.
export const FOCUS_SNOOZE_UNTIL = ['author-push', 'checks-pass', 'reply-to-me', 'for-hours', 'tomorrow'] as const;
export const FocusSnoozeRequest = Type.Object({ prKey: PrKeyText, until: Type.Union(FOCUS_SNOOZE_UNTIL.map((u) => Type.Literal(u))) }, { additionalProperties: false });
export type FocusSnoozeRequest = Static<typeof FocusSnoozeRequest>;
/** Undo a snooze, or unhide, by the PR (or alert) it concerns. */
export const FocusSubjectRequest = Type.Object({ subject: Type.String({ minLength: 1, maxLength: 300 }) }, { additionalProperties: false });
export type FocusSubjectRequest = Static<typeof FocusSubjectRequest>;
export const FocusHideRequest = FocusSubjectRequest;
export const FocusFollowUpRequest = Type.Object(
  { prKey: Type.Optional(PrKeyText), note: Type.String({ minLength: 1, maxLength: 200 }), dueAt: Type.Optional(Type.Number()), origin: Type.Union([Type.Literal('remind-me'), Type.Literal('not-me')]) },
  { additionalProperties: false },
);
export type FocusFollowUpRequest = Static<typeof FocusFollowUpRequest>;
export const FocusFollowUpDoneRequest = Type.Object({ id: Type.String({ minLength: 1 }) }, { additionalProperties: false });
export type FocusFollowUpDoneRequest = Static<typeof FocusFollowUpDoneRequest>;
/** Away mode: a duration of 1 hour to 30 days and a backup person from the directory. */
export const FocusAwayRequest = Type.Object({ hours: Type.Integer({ minimum: 1, maximum: 720 }), backupPersonId: Name }, { additionalProperties: false });
export type FocusAwayRequest = Static<typeof FocusAwayRequest>;
export const FocusAwayBackupRequest = Type.Object({ backupPersonId: Name }, { additionalProperties: false });
export type FocusAwayBackupRequest = Static<typeof FocusAwayBackupRequest>;
export const FocusEmptyRequest = Type.Object({}, { additionalProperties: false });
/** Every local-state call answers with the list as it now stands, so the screen redraws from one reply. */
export const FocusWriteResponse = FocusResponse;

/** The routes of this section (ADR-0025): `api.ts` merges every section's. */
export const focusRoutes = {
  focus: route('GET', `${API_PREFIX}/focus`, undefined, FocusResponse, FocusQuery),
  focusCount: route('GET', `${API_PREFIX}/focus/count`, undefined, FocusCountResponse),
  focusWhy: route('GET', `${API_PREFIX}/focus/why`, undefined, FocusWhyResponse, FocusWhyQuery),
  focusSnooze: route('POST', `${API_PREFIX}/focus/snooze`, FocusSnoozeRequest, FocusWriteResponse),
  focusUnsnooze: route('POST', `${API_PREFIX}/focus/snooze/undo`, FocusSubjectRequest, FocusWriteResponse),
  focusHide: route('POST', `${API_PREFIX}/focus/hide`, FocusHideRequest, FocusWriteResponse),
  focusUnhide: route('POST', `${API_PREFIX}/focus/hide/undo`, FocusSubjectRequest, FocusWriteResponse),
  focusAddFollowUp: route('POST', `${API_PREFIX}/focus/follow-ups`, FocusFollowUpRequest, FocusWriteResponse),
  focusDoneFollowUp: route('POST', `${API_PREFIX}/focus/follow-ups/done`, FocusFollowUpDoneRequest, FocusWriteResponse),
  focusAway: route('POST', `${API_PREFIX}/focus/away`, FocusAwayRequest, FocusWriteResponse),
  focusAwayBackup: route('POST', `${API_PREFIX}/focus/away/backup`, FocusAwayBackupRequest, FocusWriteResponse),
  focusBack: route('POST', `${API_PREFIX}/focus/away/end`, FocusEmptyRequest, FocusWriteResponse),
} as const;

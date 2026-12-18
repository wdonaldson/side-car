import { Type, type Static } from '@sinclair/typebox';
import { route } from './route.js';
import { API_PREFIX } from './core.js';

// ---- History (F02 US7): closed PRs the user took part in through the app -------------------------------------------

export const HISTORY_OUTCOMES = ['merged', 'closed'] as const;
export const HISTORY_SOURCES = ['github', 'ado'] as const;
export const HISTORY_INTERACTION_KINDS = [
  'viewed-file', 'commented', 'replied', 'approved', 'requested-changes', 'voted', 'merged', 'closed', 'ran-ai-review', 'snoozed', 'pinned', 'assigned', 'acted',
] as const;

/** One thing the user did on the PR through the app. `summary` is rendered by the server, never PR text. */
export const HistoryInteraction = Type.Object(
  { kind: Type.Union(HISTORY_INTERACTION_KINDS.map((k) => Type.Literal(k))), at: Type.Number(), summary: Type.String() },
  { additionalProperties: false },
);
export type HistoryInteraction = Static<typeof HistoryInteraction>;

/**
 * A closed PR in History. `outcome` is the two groups the filter uses: `merged` (GitHub merged, Azure DevOps completed)
 * and `closed` (GitHub closed, Azure DevOps abandoned); `finalState` is the platform's own word.
 */
export const HistoryEntry = Type.Object(
  {
    prKey: Type.String({ minLength: 1 }),
    source: Type.Union(HISTORY_SOURCES.map((s) => Type.Literal(s))),
    repo: Type.String(),
    number: Type.Number(),
    title: Type.String(),
    author: Type.String(),
    outcome: Type.Union(HISTORY_OUTCOMES.map((o) => Type.Literal(o))),
    finalState: Type.Union([Type.Literal('merged'), Type.Literal('closed'), Type.Literal('completed'), Type.Literal('abandoned')]),
    /** UTC ms. */
    closedAt: Type.Number(),
    url: Type.String(),
    /** What the user did, newest first. Never empty: a PR the user did nothing on through the app is not in History. */
    interactions: Type.Array(HistoryInteraction, { minItems: 1 }),
  },
  { additionalProperties: false },
);
export type HistoryEntry = Static<typeof HistoryEntry>;

export const Digits = Type.String({ pattern: '^[0-9]{1,15}$' });

/** The filters of `GET /history` (AC-F02-7.2). Query values are text, so numbers are digit strings. */
export const HistoryQuery = Type.Object(
  {
    outcome: Type.Optional(Type.Union(HISTORY_OUTCOMES.map((o) => Type.Literal(o)))),
    source: Type.Optional(Type.Union(HISTORY_SOURCES.map((s) => Type.Literal(s)))),
    /** Exact `org/repo`. */
    repo: Type.Optional(Type.String({ minLength: 1 })),
    /** Closed on or after this time, UTC ms. */
    since: Type.Optional(Digits),
    /** Closed before this time, UTC ms. */
    until: Type.Optional(Digits),
    /** Words in the title; every word must appear, any case. */
    q: Type.Optional(Type.String({ minLength: 1 })),
    limit: Type.Optional(Digits),
    offset: Type.Optional(Digits),
  },
  { additionalProperties: false },
);
export type HistoryQuery = Static<typeof HistoryQuery>;

export const HistoryResponse = Type.Object(
  {
    /** Newest closed first. */
    entries: Type.Array(HistoryEntry),
    /** How many entries match the filters, before paging. */
    total: Type.Number(),
    /** Every repo that has an entry, ignoring the repo filter, for the filter's choices. */
    repos: Type.Array(Type.String()),
    /** How many entries History holds at all, ignoring every filter: 0 means "fills as you work on PRs", not "no match". */
    all: Type.Number(),
  },
  { additionalProperties: false },
);
export type HistoryResponse = Static<typeof HistoryResponse>;

export const HistoryEntryQuery = Type.Object({ pr: Type.String({ minLength: 1 }) }, { additionalProperties: false });
export type HistoryEntryQuery = Static<typeof HistoryEntryQuery>;

/** A PR opened read-only: the user's own comments and votes, and the AI findings, as they were when it closed. */
export const HistoryDetail = Type.Object(
  {
    entry: HistoryEntry,
    comments: Type.Array(
      Type.Object({ id: Type.String(), at: Type.Number(), path: Type.Optional(Type.String()), line: Type.Optional(Type.Number()), body: Type.String() }, { additionalProperties: false }),
    ),
    votes: Type.Array(
      Type.Object(
        { at: Type.Number(), vote: Type.Union([Type.Literal('approved'), Type.Literal('requested-changes'), Type.Literal('commented'), Type.Literal('rejected')]) },
        { additionalProperties: false },
      ),
    ),
    /** The AI state is always one of these; never absent, never "clean". */
    ai: Type.Object(
      { state: Type.Union([Type.Literal('findings'), Type.Literal('none'), Type.Literal('not-run'), Type.Literal('skipped')]), reason: Type.Optional(Type.String()) },
      { additionalProperties: false },
    ),
    findings: Type.Array(
      Type.Object(
        {
          id: Type.String(),
          severity: Type.Union([Type.Literal('high'), Type.Literal('medium'), Type.Literal('low')]),
          title: Type.String(),
          detail: Type.String(),
          path: Type.Optional(Type.String()),
          line: Type.Optional(Type.Number()),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type HistoryDetail = Static<typeof HistoryDetail>;

/** The routes of this section (ADR-0025): `api.ts` merges every section's. */
export const historyRoutes = {
  history: route('GET', `${API_PREFIX}/history`, undefined, HistoryResponse, HistoryQuery),
  historyEntry: route('GET', `${API_PREFIX}/history/entry`, undefined, HistoryDetail, HistoryEntryQuery),
} as const;

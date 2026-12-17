/**
 * The server-web API (ADR-0012): TypeBox schemas, one per request body and response, and a route table that both
 * the server (to validate) and the client (to type) read. Paths start with `/api/v1`; adding a field or a route is
 * compatible, anything else is `/api/v2`. This file holds data only.
 */
import { Type, type Static, type TSchema } from '@sinclair/typebox';

export const API_PREFIX = '/api/v1';

/** The kinds of write the UI can ask for. Keep in step with `ActionKind` in @prdash/contracts (a server test checks it). */
export const ACTION_KINDS = [
  'vote', 'comment', 'reply', 'resolve', 'reopen', 'merge', 'auto-merge',
  'reviewers', 'assign', 'label', 'close', 'rerun-checks', 'nudge', 'post-finding',
] as const;

export const ActionKindSchema = Type.Union(ACTION_KINDS.map((k) => Type.Literal(k)));

export const ErrorResponse = Type.Object({ error: Type.String(), detail: Type.Optional(Type.String()) }, { additionalProperties: false });
export type ErrorResponse = Static<typeof ErrorResponse>;

/** A connected source or a review engine, as About lists it: its id (e.g. `github`, `claude-cli`). Never a secret. */
export const AboutItem = Type.Object({ id: Type.String({ minLength: 1 }) }, { additionalProperties: false });
export type AboutItem = Static<typeof AboutItem>;

/**
 * `GET /version`: what is running. `version`, `dataDir`, `licence`, `sources` and `engines` are what About shows
 * (AC-F18-6.2); none of them is a secret.
 */
/** Where the database stands against this build (ADR-0020): current, behind it (an upgrade will migrate), or ahead of it (this build must not open it). */
export const DATABASE_STATES = ['current', 'migrations-pending', 'newer'] as const;
export const DatabaseState = Type.Union(DATABASE_STATES.map((k) => Type.Literal(k)));
export type DatabaseState = Static<typeof DatabaseState>;

/** One applied migration, from `migration_history`. The backup path is left out: it is a local path. */
export const MigrationRecord = Type.Object(
  { version: Type.Integer({ minimum: 1 }), section: Type.String(), appliedAt: Type.Number(), appVersion: Type.String() },
  { additionalProperties: false },
);
export type MigrationRecord = Static<typeof MigrationRecord>;

/** The database schema as About and Settings show it. */
export const SchemaInfo = Type.Object(
  {
    /** The schema version the database is at. */
    version: Type.Integer({ minimum: 0 }),
    /** The schema version this build knows. */
    known: Type.Integer({ minimum: 0 }),
    state: DatabaseState,
    /** The app version that last opened the database, when it recorded one. */
    lastOpenedBy: Type.Optional(Type.String()),
    /** The latest migrations, newest first. */
    migrations: Type.Array(MigrationRecord),
  },
  { additionalProperties: false },
);
export type SchemaInfo = Static<typeof SchemaInfo>;

export const VersionResponse = Type.Object(
  {
    api: Type.Literal('v1'),
    app: Type.String(),
    /** The running version of the app (semver). */
    version: Type.String({ minLength: 1 }),
    /** The folder that holds the database, logs and worktrees. */
    dataDir: Type.String(),
    /** SPDX id of the licence. */
    licence: Type.String({ minLength: 1 }),
    /** The connected sources (platform connectors). */
    sources: Type.Array(AboutItem),
    /** The registered review engines. */
    engines: Type.Array(AboutItem),
    /** The database schema against this build. Absent when there is no database (a development server). */
    schema: Type.Optional(SchemaInfo),
  },
  { additionalProperties: false },
);
export type VersionResponse = Static<typeof VersionResponse>;

/** What the UI sends when the user clicks: the exact write it is about to ask for, and what the user was shown. */
export const IntentRequest = Type.Object(
  {
    kind: ActionKindSchema,
    pr: Type.String({ minLength: 1 }),
    /** Where the click happened: 'focus-card', 'review-header', 'bulk-panel'. */
    surface: Type.String({ minLength: 1 }),
    key: Type.Optional(Type.String({ minLength: 1 })),
    /** Required for votes, merges, auto-merge and reviewer changes: what happens, who sees it, whether it can be undone. */
    confirmationText: Type.Optional(Type.String({ minLength: 1 })),
    /** The head the user saw; a moved head refuses the write. */
    headSha: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);
export type IntentRequest = Static<typeof IntentRequest>;

/** An action id: single use, bound to the session that clicked, valid until `expiresAt` (UTC ms). */
export const IntentResponse = Type.Object({ actionId: Type.String({ minLength: 1 }), expiresAt: Type.Number() }, { additionalProperties: false });
export type IntentResponse = Static<typeof IntentResponse>;

/** The sample write: a comment on a PR. */
export const SampleActionRequest = Type.Object(
  { actionId: Type.String({ minLength: 1 }), pr: Type.String({ minLength: 1 }), body: Type.String({ minLength: 1 }) },
  { additionalProperties: false },
);
export type SampleActionRequest = Static<typeof SampleActionRequest>;

export const SampleActionResponse = Type.Object(
  {
    outcome: Type.Union([Type.Literal('succeeded'), Type.Literal('refused'), Type.Literal('failed')]),
    platformRef: Type.Optional(Type.String()),
    reason: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type SampleActionResponse = Static<typeof SampleActionResponse>;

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

const Digits = Type.String({ pattern: '^[0-9]{1,15}$' });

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

// ---- Sources (F01 US1): the connected hosts and what was discovered under them ---------------------------------------

export const SOURCE_PLATFORMS = ['github', 'ado'] as const;
/** The API layouts the add flow offers (plan D9). Azure DevOps Server is registered but not offered in v0.1. */
export const SOURCE_EDITIONS = ['github.com', 'ghec', 'ghes', 'ado-services', 'ado-server'] as const;
/** What the credential can do at a source or a node. */
export const SOURCE_ACCESS = ['ok', 'no-access', 'sso-required', 'unreachable'] as const;

/** One organisation, project or repository under a source. `key` is the settings scope key. Access states other than `ok` have no children. */
export const ScopeNodeView = Type.Object(
  {
    key: Type.String({ minLength: 1 }),
    level: Type.Union([Type.Literal('org'), Type.Literal('project'), Type.Literal('repo')]),
    /** The parent node's key; absent for a top-level node. */
    parent: Type.Optional(Type.String()),
    name: Type.String(),
    access: Type.Union([Type.Literal('ok'), Type.Literal('no-access'), Type.Literal('sso-required')]),
    archived: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type ScopeNodeView = Static<typeof ScopeNodeView>;

/** Who the credential is on the platform: what the Sources panel shows, never a token. */
export const SourceIdentityView = Type.Object(
  {
    login: Type.String(),
    kind: Type.Union([Type.Literal('person'), Type.Literal('service'), Type.Literal('bot')]),
    displayName: Type.Optional(Type.String()),
    /** False when the credential cannot read teams or groups, so team review requests and team code owners are not recognised. */
    groupsReadable: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
export type SourceIdentityView = Static<typeof SourceIdentityView>;

export const SourceView = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    platform: Type.Union(SOURCE_PLATFORMS.map((p) => Type.Literal(p))),
    edition: Type.String(),
    baseUrl: Type.String(),
    displayName: Type.String(),
    addedAt: Type.Number(),
    lastDiscoveredAt: Type.Optional(Type.Number()),
    access: Type.Union(SOURCE_ACCESS.map((a) => Type.Literal(a))),
    identity: Type.Optional(SourceIdentityView),
    nodes: Type.Array(ScopeNodeView),
  },
  { additionalProperties: false },
);
export type SourceView = Static<typeof SourceView>;

export const SourcesResponse = Type.Object({ sources: Type.Array(SourceView) }, { additionalProperties: false });
export type SourcesResponse = Static<typeof SourcesResponse>;

/**
 * Adds a source. `url` is what the user typed (a host, or an organisation address on Azure DevOps); the server normalises it.
 * `credentialRef` names a credential in Settings (F12); it is a reference, never a token.
 */
export const AddSourceRequest = Type.Object(
  {
    platform: Type.Union(SOURCE_PLATFORMS.map((p) => Type.Literal(p))),
    edition: Type.Union(SOURCE_EDITIONS.map((e) => Type.Literal(e))),
    url: Type.String({ minLength: 1, maxLength: 2048 }),
    credentialRef: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
  },
  { additionalProperties: false },
);
export type AddSourceRequest = Static<typeof AddSourceRequest>;

export const SourceIdRequest = Type.Object({ id: Type.String({ minLength: 1 }) }, { additionalProperties: false });
export type SourceIdRequest = Static<typeof SourceIdRequest>;

export const RemoveSourceResponse = Type.Object({ removed: Type.Literal(true) }, { additionalProperties: false });
export type RemoveSourceResponse = Static<typeof RemoveSourceResponse>;

export interface RouteDef<Body extends TSchema | undefined = TSchema | undefined, Res extends TSchema = TSchema, Query extends TSchema | undefined = TSchema | undefined> {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly body: Body;
  readonly response: Res;
  /** The query string, when the route has one: an object of optional text fields. */
  readonly query?: Query;
}

const route = <Body extends TSchema | undefined, Res extends TSchema, Query extends TSchema | undefined = undefined>(
  method: 'GET' | 'POST', path: string, body: Body, response: Res, query?: Query,
): RouteDef<Body, Res, Query> => ({ method, path, body, response, ...(query === undefined ? {} : { query }) });

/** Every route the UI may call. A section adds its routes here, with their schemas, in the same change as the handler. */
export const routes = {
  version: route('GET', `${API_PREFIX}/version`, undefined, VersionResponse),
  intent: route('POST', `${API_PREFIX}/actions/intent`, IntentRequest, IntentResponse),
  sampleAction: route('POST', `${API_PREFIX}/actions/sample`, SampleActionRequest, SampleActionResponse),
  history: route('GET', `${API_PREFIX}/history`, undefined, HistoryResponse, HistoryQuery),
  historyEntry: route('GET', `${API_PREFIX}/history/entry`, undefined, HistoryDetail, HistoryEntryQuery),
  sources: route('GET', `${API_PREFIX}/sources`, undefined, SourcesResponse),
  addSource: route('POST', `${API_PREFIX}/sources`, AddSourceRequest, SourceView),
  rediscoverSource: route('POST', `${API_PREFIX}/sources/rediscover`, SourceIdRequest, SourceView),
  removeSource: route('POST', `${API_PREFIX}/sources/remove`, SourceIdRequest, RemoveSourceResponse),
} as const;

export type Routes = typeof routes;
export type BodyOf<R extends RouteDef> = R['body'] extends TSchema ? Static<R['body']> : undefined;
export type ResponseOf<R extends RouteDef> = Static<R['response']>;
export type QueryOf<R extends RouteDef> = NonNullable<R['query']> extends TSchema ? Static<NonNullable<R['query']>> : undefined;

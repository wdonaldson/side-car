/**
 * The server-web API (ADR-0012): TypeBox schemas, one per request body and response, and a route table that both
 * the server (to validate) and the client (to type) read. Paths start with `/api/v1`; adding a field or a route is
 * compatible, anything else is `/api/v2`. This file holds data only.
 */
import { Type, type Static, type TLiteral, type TSchema } from '@sinclair/typebox';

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
    /** Whether sync leaves this node alone, and why: set on the node itself, or inherited from the org, source or settings above it. */
    exclusion: Type.Object(
      {
        excluded: Type.Boolean(),
        /** True when the value is set on this node itself. */
        own: Type.Boolean(),
        /** Where an inherited value comes from. */
        by: Type.Optional(Type.Object({ key: Type.String(), name: Type.String(), level: Type.Union([Type.Literal('source'), Type.Literal('org'), Type.Literal('repo'), Type.Literal('global')]) }, { additionalProperties: false })),
      },
      { additionalProperties: false },
    ),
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

/** Excludes or includes one organisation, project or repository of a source (`key` is the node's key). The reply is the source as it now stands. */
export const SetExclusionRequest = Type.Object(
  { id: Type.String({ minLength: 1 }), key: Type.String({ minLength: 1 }), excluded: Type.Boolean() },
  { additionalProperties: false },
);
export type SetExclusionRequest = Static<typeof SetExclusionRequest>;

export const RemoveSourceResponse = Type.Object({ removed: Type.Literal(true) }, { additionalProperties: false });
export type RemoveSourceResponse = Static<typeof RemoveSourceResponse>;

// ---- Credentials: where each secret is kept, never the secret (F12 US1) ----

export const CREDENTIAL_KINDS = ['file', 'keychain', 'cli-login', 'ssh-key', 'ssh-agent', 'api-token', 'github-app'] as const;
export const CREDENTIAL_PURPOSES = ['api', 'git'] as const;
export const CREDENTIAL_HOLDERS = ['personal', 'service', 'shared'] as const;
export const CREDENTIAL_RESULTS = ['ok', 'unavailable', 'rejected', 'sso-required', 'no-access', 'unreachable', 'git-failed'] as const;

/** What the last test and the last use of a credential said. Every phrase is one the server wrote; none is platform text, and none is a secret. */
export const CredentialStatusView = Type.Object(
  {
    identityLogin: Type.Optional(Type.String()),
    scopes: Type.Optional(Type.Array(Type.String())),
    expiresAt: Type.Optional(Type.Number()),
    permsWarning: Type.Optional(Type.Union([Type.Literal('group-readable'), Type.Literal('world-readable')])),
    permsMode: Type.Optional(Type.String()),
    lastTestAt: Type.Optional(Type.Number()),
    lastResult: Type.Optional(Type.Union(CREDENTIAL_RESULTS.map((r) => Type.Literal(r)))),
    lastResultDetail: Type.Optional(Type.String()),
    gitResult: Type.Optional(Type.Union([Type.Literal('ok'), Type.Literal('failed'), Type.Literal('not-run')])),
    gitRepo: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type CredentialStatusView = Static<typeof CredentialStatusView>;

/** One credential reference. `locator` names where the secret is kept (a path, an item name, a tool): it is never the secret. */
export const CredentialView = Type.Object(
  {
    id: Type.String(),
    name: Type.String(),
    scopeRef: Type.String(),
    purpose: Type.Union(CREDENTIAL_PURPOSES.map((p) => Type.Literal(p))),
    kind: Type.Union(CREDENTIAL_KINDS.map((k) => Type.Literal(k))),
    locator: Type.String(),
    holder: Type.Union(CREDENTIAL_HOLDERS.map((h) => Type.Literal(h))),
    /** A date the user recorded (UTC ms). The platform's own answer is in `status.expiresAt`. */
    expiresAt: Type.Optional(Type.Number()),
    createdAt: Type.Number(),
    status: Type.Optional(CredentialStatusView),
  },
  { additionalProperties: false },
);
export type CredentialView = Static<typeof CredentialView>;

export const CredentialsResponse = Type.Object({ credentials: Type.Array(CredentialView) }, { additionalProperties: false });
export type CredentialsResponse = Static<typeof CredentialsResponse>;

/**
 * Adds a credential reference. No field takes a secret: the server refuses a value of any field that looks like one, in
 * words that do not repeat it (AC-F12-1.2). Fields have no length limits here so that check, not a schema message, answers.
 */
export const CreateCredentialRequest = Type.Object(
  {
    name: Type.String(),
    scopeRef: Type.String(),
    purpose: Type.Union(CREDENTIAL_PURPOSES.map((p) => Type.Literal(p))),
    kind: Type.Union(CREDENTIAL_KINDS.map((k) => Type.Literal(k))),
    locator: Type.String(),
    holder: Type.Optional(Type.Union(CREDENTIAL_HOLDERS.map((h) => Type.Literal(h)))),
    expiresAt: Type.Optional(Type.Number()),
  },
  { additionalProperties: false },
);
export type CreateCredentialRequest = Static<typeof CreateCredentialRequest>;

export const CredentialIdRequest = Type.Object({ id: Type.String() }, { additionalProperties: false });
export type CredentialIdRequest = Static<typeof CredentialIdRequest>;

export const RemoveCredentialResponse = Type.Object({ removed: Type.Literal(true) }, { additionalProperties: false });
export type RemoveCredentialResponse = Static<typeof RemoveCredentialResponse>;

/** One named check of testing a credential (F12): what was found, and when it failed, what to do. Phrases are written by the server, never taken from a platform. */
export const CredentialCheckView = Type.Object(
  {
    id: Type.Union([Type.Literal('identity'), Type.Literal('access'), Type.Literal('scopes'), Type.Literal('expiry'), Type.Literal('git')]),
    ok: Type.Boolean(),
    phrase: Type.String(),
    action: Type.Optional(Type.String()),
    /** The check was not run, so it is neither a pass nor a failure: show it as "not tested". */
    skipped: Type.Optional(Type.Literal(true)),
  },
  { additionalProperties: false },
);
export type CredentialCheckView = Static<typeof CredentialCheckView>;

/** What testing a source's credential found: the checks, and the one result they add up to. */
export const TestSourceResponse = Type.Object(
  {
    credentialId: Type.String(),
    /** The credential's own results, or `rate-limited` / `inconclusive`: the platform said nothing about the credential, so none is recorded. */
    result: Type.Union([...CREDENTIAL_RESULTS, 'rate-limited', 'inconclusive'].map((r) => Type.Literal(r))),
    checks: Type.Array(CredentialCheckView),
    testedAt: Type.Number(),
    /** When the platform allows more requests, when it said (a `rate-limited` result). */
    retryAt: Type.Optional(Type.Number()),
  },
  { additionalProperties: false },
);
export type TestSourceResponse = Static<typeof TestSourceResponse>;

// ---- Sync status and Sync now (F01 US2) ----

/**
 * Where a source's sync stands, as the Synced chip shows it: `synced` (with the time since), `syncing`, `partial` (paused alone,
 * with the time it may try again), `stale` (the last good sync is older than three intervals), `failed` (the last poll could not
 * run, with why), or `never` (no poll has finished yet).
 */
export const SYNC_STATES = ['never', 'syncing', 'synced', 'partial', 'stale', 'failed'] as const;
export type SyncState = (typeof SYNC_STATES)[number];

export const SyncSourceStatus = Type.Object(
  {
    sourceId: Type.String({ minLength: 1 }),
    displayName: Type.String(),
    state: Type.Union(SYNC_STATES.map((k) => Type.Literal(k))),
    /** When a poll last finished well (UTC ms of the app's clock), or null if none has. */
    lastGoodSyncAt: Type.Union([Type.Number(), Type.Null()]),
    /** How old the last good sync is, in ms; null if none. */
    staleAgeMs: Type.Union([Type.Number(), Type.Null()]),
    /** Why the last poll stopped short or failed. A short phrase, never text from a PR and never a credential. */
    reason: Type.Optional(Type.String()),
    /** When a partial source may try again (UTC ms). */
    resumeAt: Type.Optional(Type.Number()),
    /** When the running poll started. */
    startedAt: Type.Optional(Type.Number()),
  },
  { additionalProperties: false },
);
export type SyncSourceStatus = Static<typeof SyncSourceStatus>;

export const SyncStatusResponse = Type.Object({ sources: Type.Array(SyncSourceStatus) }, { additionalProperties: false });
export type SyncStatusResponse = Static<typeof SyncStatusResponse>;

// ---- The state of the data (F18 story 8: why a screen is empty) ----

/** Which phase the data is in, computed once on the server: no source yet, the first sync still reading, a source that is not delivering, or ready. */
export const DATA_PHASES = ['no-source', 'first-sync', 'problem', 'ready'] as const;
export type DataPhase = (typeof DATA_PHASES)[number];

/**
 * What the last poll says about a source's credential, from the sync alone: `ok` (a poll reached the platform with it), `refused`
 * (the platform said no; an expired token reads the same), `missing` (the app could not read the secret where it was told it is),
 * or `unknown` (no poll has used it yet). Never a token and never platform text.
 */
export const DATA_CREDENTIALS = ['ok', 'missing', 'refused', 'unknown'] as const;
export type DataCredential = (typeof DATA_CREDENTIALS)[number];

export const DataStateSource = Type.Object(
  {
    sourceId: Type.String({ minLength: 1 }),
    displayName: Type.String(),
    state: Type.Union(SYNC_STATES.map((k) => Type.Literal(k))),
    reason: Type.Optional(Type.String()),
    resumeAt: Type.Optional(Type.Number()),
    credential: Type.Union(DATA_CREDENTIALS.map((k) => Type.Literal(k))),
  },
  { additionalProperties: false },
);
export type DataStateSource = Static<typeof DataStateSource>;

/** `sources` lists the worst first. `openPrs` is the open pull requests the snapshots hold, or null when that is not known (nothing has synced well): never 0 for unknown. */
export const DataStateResponse = Type.Object(
  {
    phase: Type.Union(DATA_PHASES.map((k) => Type.Literal(k))),
    sources: Type.Array(DataStateSource),
    openPrs: Type.Union([Type.Number(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type DataStateResponse = Static<typeof DataStateResponse>;

/** `sourceId` omitted means every source. */
export const SyncNowRequest = Type.Object({ sourceId: Type.Optional(Type.String({ minLength: 1 })) }, { additionalProperties: false });
export type SyncNowRequest = Static<typeof SyncNowRequest>;

/** `started`: a poll was queued to run now, past active hours. `joined`: one is already running or queued, and this click joined it. */
export const SyncNowResponse = Type.Object(
  { sources: Type.Array(Type.Object({ sourceId: Type.String(), outcome: Type.Union([Type.Literal('started'), Type.Literal('joined')]) }, { additionalProperties: false })) },
  { additionalProperties: false },
);
export type SyncNowResponse = Static<typeof SyncNowResponse>;

// ---- The directory: who I am on each source, and who is one person (F01 US6) ----

/** An account on a source, the way a link names it. */
export const DirectoryAccountKey = Type.Object({ sourceId: Type.String({ minLength: 1 }), platformUserId: Type.String({ minLength: 1 }) }, { additionalProperties: false });
export type DirectoryAccountKey = Static<typeof DirectoryAccountKey>;

/** One account on one source, as the identity panel shows it. `isMe`: the owner's own account there. `personId`: null when it is on its own. */
export const DirectoryAccount = Type.Object(
  {
    sourceId: Type.String(),
    sourceName: Type.String(),
    platformUserId: Type.String(),
    login: Type.String(),
    displayName: Type.Optional(Type.String()),
    email: Type.Optional(Type.String()),
    emailVerified: Type.Optional(Type.Boolean()),
    kind: Type.Union([Type.Literal('person'), Type.Literal('service'), Type.Literal('bot')]),
    isMe: Type.Boolean(),
    personId: Type.Union([Type.String(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type DirectoryAccount = Static<typeof DirectoryAccount>;

/** One human with two or more accounts. */
export const DirectoryPerson = Type.Object(
  { id: Type.String(), displayName: Type.String(), accounts: Type.Array(DirectoryAccountKey) },
  { additionalProperties: false },
);
export type DirectoryPerson = Static<typeof DirectoryPerson>;

/** Two accounts that look like one person. `verified-email`: the platform vouches for both and the app links them itself. `email`: the same address, not vouched for: the user is asked. */
export const DirectorySuggestion = Type.Object(
  { a: DirectoryAccountKey, b: DirectoryAccountKey, email: Type.String(), basis: Type.Union([Type.Literal('verified-email'), Type.Literal('email')]) },
  { additionalProperties: false },
);
export type DirectorySuggestion = Static<typeof DirectorySuggestion>;

/** One feature that works less well because the credential cannot read groups: what it is, how it degrades, and what would fix it. */
export const DirectoryDegradation = Type.Object(
  {
    feature: Type.Union([Type.Literal('team-review-requests'), Type.Literal('codeowners-teams'), Type.Literal('load-by-team')]),
    title: Type.String(),
    effect: Type.String(),
    fix: Type.String(),
  },
  { additionalProperties: false },
);
export type DirectoryDegradation = Static<typeof DirectoryDegradation>;

/** A connected source, and what its credential cannot do. `groupsReadable` is left out when the platform did not say; then nothing is claimed. */
export const DirectorySource = Type.Object(
  { id: Type.String(), name: Type.String(), groupsReadable: Type.Optional(Type.Boolean()), degraded: Type.Array(DirectoryDegradation) },
  { additionalProperties: false },
);
export type DirectorySource = Static<typeof DirectorySource>;

export const DirectoryResponse = Type.Object(
  { sources: Type.Array(DirectorySource), accounts: Type.Array(DirectoryAccount), people: Type.Array(DirectoryPerson), suggestions: Type.Array(DirectorySuggestion) },
  { additionalProperties: false },
);
export type DirectoryResponse = Static<typeof DirectoryResponse>;

/** The user says these two accounts are one person. */
export const LinkAccountsRequest = Type.Object({ a: DirectoryAccountKey, b: DirectoryAccountKey }, { additionalProperties: false });
export type LinkAccountsRequest = Static<typeof LinkAccountsRequest>;

/** The user says this account is not that person. */
export const UnlinkAccountRequest = DirectoryAccountKey;
export type UnlinkAccountRequest = DirectoryAccountKey;

/**
 * The live channel (ADR-0008): a WebSocket at `LIVE_PATH`. The service tails the change-event log and says which data to read
 * again; it never carries the data itself. `hello` is sent once on connect with the last event number seen.
 */
export const LIVE_PATH = `${API_PREFIX}/live`;
export const LiveMessage = Type.Union([
  Type.Object({ type: Type.Literal('hello'), seq: Type.Integer({ minimum: 0 }) }, { additionalProperties: false }),
  Type.Object({ type: Type.Literal('invalidate'), keys: Type.Array(Type.String()), seq: Type.Integer({ minimum: 0 }) }, { additionalProperties: false }),
]);
export type LiveMessage = Static<typeof LiveMessage>;
/** What `invalidate` says about sync: read `GET /sync/status` again. */
export const LIVE_KEY_SYNC_STATUS = 'sync.status';
/** What `invalidate` says about the directory: read `GET /directory` again (an account appeared or changed, two were linked). */
export const LIVE_KEY_DIRECTORY = 'directory';
/** What `invalidate` says about credentials: a status changed (a result, a warning, an expiry); read `GET /credentials` again. */
export const LIVE_KEY_CREDENTIALS = 'credentials';
/** What `invalidate` says about the cached pull requests: read the queue again. */
export const LIVE_KEY_PULL_REQUESTS = 'pull-requests';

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
const OrUnknown = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Literal(UNKNOWN)]);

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
    /** What decided the risk tier (a path rule, a content check). */
    riskFrom: Type.String(),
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
  queue: route('GET', `${API_PREFIX}/queue`, undefined, QueueResponse, QueueQuery),
  queueSettings: route('GET', `${API_PREFIX}/queue/settings`, undefined, QueueSettings),
  setQueueSettings: route('POST', `${API_PREFIX}/queue/settings`, QueueSettings, QueueSettings),
  history: route('GET', `${API_PREFIX}/history`, undefined, HistoryResponse, HistoryQuery),
  historyEntry: route('GET', `${API_PREFIX}/history/entry`, undefined, HistoryDetail, HistoryEntryQuery),
  sources: route('GET', `${API_PREFIX}/sources`, undefined, SourcesResponse),
  addSource: route('POST', `${API_PREFIX}/sources`, AddSourceRequest, SourceView),
  rediscoverSource: route('POST', `${API_PREFIX}/sources/rediscover`, SourceIdRequest, SourceView),
  removeSource: route('POST', `${API_PREFIX}/sources/remove`, SourceIdRequest, RemoveSourceResponse),
  testSource: route('POST', `${API_PREFIX}/sources/test`, SourceIdRequest, TestSourceResponse),
  setExclusion: route('POST', `${API_PREFIX}/sources/exclusion`, SetExclusionRequest, SourceView),
  syncStatus: route('GET', `${API_PREFIX}/sync/status`, undefined, SyncStatusResponse),
  dataState: route('GET', `${API_PREFIX}/data-state`, undefined, DataStateResponse),
  syncNow: route('POST', `${API_PREFIX}/sync/now`, SyncNowRequest, SyncNowResponse),
  credentials: route('GET', `${API_PREFIX}/credentials`, undefined, CredentialsResponse),
  createCredential: route('POST', `${API_PREFIX}/credentials`, CreateCredentialRequest, CredentialView),
  removeCredential: route('POST', `${API_PREFIX}/credentials/remove`, CredentialIdRequest, RemoveCredentialResponse),
  credentialStatus: route('GET', `${API_PREFIX}/credentials/status`, undefined, CredentialStatusView, CredentialIdRequest),
  directory: route('GET', `${API_PREFIX}/directory`, undefined, DirectoryResponse),
  linkAccounts: route('POST', `${API_PREFIX}/directory/link`, LinkAccountsRequest, DirectoryResponse),
  unlinkAccount: route('POST', `${API_PREFIX}/directory/unlink`, UnlinkAccountRequest, DirectoryResponse),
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

export type Routes = typeof routes;
export type BodyOf<R extends RouteDef> = R['body'] extends TSchema ? Static<R['body']> : undefined;
export type ResponseOf<R extends RouteDef> = Static<R['response']>;
export type QueryOf<R extends RouteDef> = NonNullable<R['query']> extends TSchema ? Static<NonNullable<R['query']>> : undefined;

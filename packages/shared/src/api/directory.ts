import { Type, type Static } from '@sinclair/typebox';
import { route } from './route.js';
import { API_PREFIX } from './core.js';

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

/** The routes of this section (ADR-0025): `api.ts` merges every section's. */
export const directoryRoutes = {
  directory: route('GET', `${API_PREFIX}/directory`, undefined, DirectoryResponse),
  linkAccounts: route('POST', `${API_PREFIX}/directory/link`, LinkAccountsRequest, DirectoryResponse),
  unlinkAccount: route('POST', `${API_PREFIX}/directory/unlink`, UnlinkAccountRequest, DirectoryResponse),
} as const;

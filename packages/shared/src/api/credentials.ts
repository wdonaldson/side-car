import { Type, type Static } from '@sinclair/typebox';
import { route } from './route.js';
import { API_PREFIX } from './core.js';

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

/** The routes of this section (ADR-0025): `api.ts` merges every section's. */
export const credentialsRoutes = {
  credentials: route('GET', `${API_PREFIX}/credentials`, undefined, CredentialsResponse),
  createCredential: route('POST', `${API_PREFIX}/credentials`, CreateCredentialRequest, CredentialView),
  removeCredential: route('POST', `${API_PREFIX}/credentials/remove`, CredentialIdRequest, RemoveCredentialResponse),
  credentialStatus: route('GET', `${API_PREFIX}/credentials/status`, undefined, CredentialStatusView, CredentialIdRequest),
} as const;

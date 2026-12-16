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

export interface RouteDef<Body extends TSchema | undefined = TSchema | undefined, Res extends TSchema = TSchema> {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly body: Body;
  readonly response: Res;
}

const route = <Body extends TSchema | undefined, Res extends TSchema>(
  method: 'GET' | 'POST', path: string, body: Body, response: Res,
): RouteDef<Body, Res> => ({ method, path, body, response });

/** Every route the UI may call. A section adds its routes here, with their schemas, in the same change as the handler. */
export const routes = {
  version: route('GET', `${API_PREFIX}/version`, undefined, VersionResponse),
  intent: route('POST', `${API_PREFIX}/actions/intent`, IntentRequest, IntentResponse),
  sampleAction: route('POST', `${API_PREFIX}/actions/sample`, SampleActionRequest, SampleActionResponse),
} as const;

export type Routes = typeof routes;
export type BodyOf<R extends RouteDef> = R['body'] extends TSchema ? Static<R['body']> : undefined;
export type ResponseOf<R extends RouteDef> = Static<R['response']>;

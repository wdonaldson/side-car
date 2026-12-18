import { Type, type Static } from '@sinclair/typebox';
import { route } from './route.js';
import { API_PREFIX } from './core.js';
import { TestSourceResponse } from './credentials.js';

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

/** The routes of this section (ADR-0025): `api.ts` merges every section's. */
export const sourcesRoutes = {
  sources: route('GET', `${API_PREFIX}/sources`, undefined, SourcesResponse),
  addSource: route('POST', `${API_PREFIX}/sources`, AddSourceRequest, SourceView),
  rediscoverSource: route('POST', `${API_PREFIX}/sources/rediscover`, SourceIdRequest, SourceView),
  removeSource: route('POST', `${API_PREFIX}/sources/remove`, SourceIdRequest, RemoveSourceResponse),
  testSource: route('POST', `${API_PREFIX}/sources/test`, SourceIdRequest, TestSourceResponse),
  setExclusion: route('POST', `${API_PREFIX}/sources/exclusion`, SetExclusionRequest, SourceView),
} as const;

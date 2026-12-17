// Public surface of `connectors` (tier 2, ADR-0013). Other sections import only from here. The section holds the
// platform-neutral model as data, the failures a connector throws, and (F01 T008 onward) the GitHub and Azure DevOps read
// clients behind the `SourceConnector` contract. It never stores, schedules or decides anything.
export { InvolvementHitSchema, ModelError, OwnershipRuleSchema, PullRequestDetailSchema, TeamSchema, parseInvolvementHit, parseOwnershipRule, parsePullRequestDetail, parseTeam } from './domain/model.js';
export { MAX_TRAILER_LINES, MAX_TRAILER_LINE_LENGTH, extractTrailers } from './domain/trailers.js';
export { matchCodeowners, parseCodeowners } from './domain/codeowners.js';
export type { CodeownersProblem, ParsedCodeowners } from './domain/codeowners.js';
export { ConnectorFailure, asConnectorFailure, noAccess, notFound, rateLimited, ssoRequired, unauthorized, unreachable } from './domain/errors.js';
export const CONNECTORS_NAMESPACE = 'prdash:connectors';
export { GITHUB_EDITIONS, githubEdition, normaliseGithubUrl } from './domain/editions.js';
export type { GithubEdition, GithubEditionId } from './domain/editions.js';
export { createGithubConnector } from './adapters/github/connector.js';
export type { GithubConnectorOptions } from './adapters/github/connector.js';
export { ADO_EDITIONS, adoEdition, normaliseAdoUrl } from './domain/ado-editions.js';
export type { AdoEdition, AdoEditionId } from './domain/ado-editions.js';
export { createAdoConnector } from './adapters/ado/connector.js';
export type { AdoConnectorOptions } from './adapters/ado/connector.js';
export { matchPathPolicies } from './domain/path-policy.js';
export { createNetworkFetch, describeNetwork, isDirect, networkFromEnv } from './adapters/http.js';
export type { NetworkConfig, NetworkFetch } from './adapters/http.js';
export { webUrlOf } from './domain/web-url.js';

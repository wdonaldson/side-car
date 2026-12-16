// Public surface of `connectors` (tier 2, ADR-0013). Other sections import only from here. The section holds the
// platform-neutral model as data, the failures a connector throws, and (F01 T008 onward) the GitHub and Azure DevOps read
// clients behind the `SourceConnector` contract. It never stores, schedules or decides anything.
export { InvolvementHitSchema, ModelError, OwnershipRuleSchema, PullRequestDetailSchema, TeamSchema, parseInvolvementHit, parseOwnershipRule, parsePullRequestDetail, parseTeam } from './domain/model.js';
export { ConnectorFailure, asConnectorFailure, noAccess, notFound, rateLimited, ssoRequired, unauthorized, unreachable } from './domain/errors.js';
export const CONNECTORS_NAMESPACE = 'prdash:connectors';

import type { FastifyReply, FastifyRequest } from 'fastify';
import { graphGroupJson, groupDescriptor, idOfDescriptor, identityJson, identityRef, projectDescriptor, teamIdentityJson } from '../shapes.js';
import type { RouteGroup } from './context.js';

export const identityRoutes: RouteGroup = (d) => {
  const { route, list, cur, st, ctxOf, fail, notFound, flavor } = d;
  // --- who am I, identities
  route('/connectionData', ({ ctx, req }) => {
    const me = identityJson(ctx, st(req).login ?? '');
    return {
      authenticatedUser: me, authorizedUser: me,
      instanceId: cur.world.orgId, deploymentId: cur.world.orgId, deploymentType: flavor === 'services' ? 'hosted' : 'onPremises',
      locationServiceData: { serviceOwner: '00025394-6065-48ca-87d9-7f5672854ef7', defaultAccessMappingMoniker: 'PublicAccessMapping', lastChangeId: 1, lastChangeId64: 1 },
    };
  }, { noVersion: true, orgOnly: true });

  route('/identities', ({ ctx, q, reply }) => {
    // The real service answers `descriptors=` with identity descriptors (`Microsoft.IdentityModel.Claims.ClaimsIdentity;...`), and for a Graph
    // subject descriptor (`aad.`, `msa.`, `vssgp.`, `svc.`) it answers 200 with a `null` in that place, not an error and not the identity.
    // `subjectDescriptors=` is the one that takes those.
    const nulls = q['descriptors']?.split(',').filter((x) => x !== '' && !x.includes(';'));
    if (nulls !== undefined && nulls.length > 0 && q['identityIds'] === undefined && q['subjectDescriptors'] === undefined) return list(nulls.map(() => null));
    const ids = (q['identityIds']?.split(',') ?? (q['subjectDescriptors'] === undefined ? undefined : q['subjectDescriptors'].split(',').map(idOfDescriptor)))?.filter((x) => x !== '');
    const text = q['filterValue']?.toLowerCase();
    if (ids === undefined && text === undefined) return fail(reply, 400, 'Specify identityIds, subjectDescriptors or searchFilter and filterValue.', 'ArgumentException');
    const people = [...cur.world.identities.values()]
      .filter((i) => (ids ? ids.includes(i.id) : `${i.displayName} ${i.uniqueName}`.toLowerCase().includes(text ?? '')))
      .map((i) => identityJson(ctx, i.key));
    const groups = ids === undefined ? [] : cur.world.projects.flatMap((p) => [...p.teams, ...p.groups].filter((t) => ids.includes(t.id)).map((t) => teamIdentityJson(ctx, p, t)));
    return list([...people, ...groups]);
  }, { preview: true, orgOnly: true });

  // --- the Graph API (hosted service only; a PAT without the identity scope is refused)
  const graphRefused = (req: FastifyRequest, reply: FastifyReply): FastifyReply | undefined => {
    if (flavor !== 'services') return notFound(reply, 'The Graph API');
    const me = st(req).login;
    return [...cur.world.tokens.values()].some((t) => t.identity === me && t.noGraph)
      ? fail(reply, 403, 'VS403283: The personal access token does not have the Graph (Identity) read scope needed for this request.', 'UnauthorizedRequestException')
      : undefined;
  };
  route('/graph/descriptors/:storageKey', ({ params, req, reply }) => {
    const refused = graphRefused(req, reply);
    if (refused) return refused;
    const key = params['storageKey'] ?? '';
    const known = cur.world.projects.some((p) => p.id === key || [...p.teams, ...p.groups].some((g) => g.id === key)) || [...cur.world.identities.values()].some((i) => i.id === key);
    return known ? { value: projectDescriptor(key) } : notFound(reply, `The storage key "${key}"`);
  }, { preview: true, orgOnly: true });
  route('/graph/groups', ({ q, req, reply, ctx }) => {
    const refused = graphRefused(req, reply);
    if (refused) return refused;
    const scope = q['scopeDescriptor'];
    const inScope = cur.world.projects.filter((p) => scope === undefined || projectDescriptor(p.id) === scope);
    return list(inScope.flatMap((p) => [...p.teams, ...p.groups].map((g) => graphGroupJson(ctx, p, g))));
  }, { preview: true, orgOnly: true });
  route('/graph/memberships/:descriptor', ({ params, q, req, reply }) => {
    const refused = graphRefused(req, reply);
    if (refused) return refused;
    if (q['direction'] !== 'down') return fail(reply, 400, 'The mock answers direction=down only.', 'ArgumentException');
    const id = idOfDescriptor(params['descriptor'] ?? '');
    const g = cur.world.projects.flatMap((p) => [...p.teams, ...p.groups]).find((x) => x.id === id);
    if (!g) return notFound(reply, `The group "${params['descriptor']}"`);
    const people = g.members.map((m) => ({ containerDescriptor: groupDescriptor(g.id), memberDescriptor: identityRef(ctxOf(req), m)['descriptor'] }));
    const nested = g.memberGroupIds.map((n) => ({ containerDescriptor: groupDescriptor(g.id), memberDescriptor: groupDescriptor(n) }));
    return list([...people, ...nested]);
  }, { preview: true, orgOnly: true });
};

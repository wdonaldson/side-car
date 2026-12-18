import { paginate } from '../paginate.js';
import { authedUserJson, orgJson, repoJson, teamJson } from '../shapes.js';
import type { RouteGroup } from './context.js';

export const userRoutes: RouteGroup = (api, d) => {
  const { cur, st, ctxOf, notFound, rateOf } = d;
  api.get('/rate_limit', (req) => {
    const r = rateOf(st(req).token ?? '', st(req).rate?.remaining === 0);
    const bucket = { limit: r.limit, remaining: r.remaining, used: r.used, reset: r.reset };
    return { resources: { core: bucket, graphql: bucket, search: { limit: 30, remaining: 30, used: 0, reset: r.reset } }, rate: bucket };
  });

  api.get('/user', (req) => authedUserJson(ctxOf(req), st(req).login ?? ''));

  // The verified addresses: only with the `user:email` scope (GitHub answers 404 without it).
  api.get('/user/emails', (req, reply) => {
    const token = cur.world.tokens.get(st(req).token ?? '');
    if (token === undefined || !token.scopes.includes('user:email')) return notFound(reply);
    const user = cur.world.users.get(st(req).login ?? '');
    return user?.email == null ? [] : [{ email: user.email, primary: true, verified: true, visibility: user.emailPublic ? 'public' : 'private' }];
  });

  api.get('/user/orgs', (req, reply) => {
    const mine = [...cur.world.orgs.values()].filter((o) => o.teams.some((t) => t.members.includes(st(req).login ?? '')));
    const ctx = ctxOf(req);
    return paginate(req, reply, mine, st(req).pageCap).map((o) => orgJson(ctx, o));
  });

  // The teams the viewer is in, across organisations (`team-review-requested:` needs them).
  api.get('/user/teams', (req, reply) => {
    const me = st(req).login ?? '';
    const ctx = ctxOf(req);
    const mine = [...cur.world.orgs.values()].flatMap((o) => o.teams.filter((t) => t.members.includes(me)).map((t) => ({ o, t })));
    return paginate(req, reply, mine, st(req).pageCap).map(({ o, t }) => ({ ...teamJson(ctx, o, t), organization: orgJson(ctx, o) }));
  });

  // The repos the viewer owns, collaborates on, or reaches through an organisation, by `affiliation` (default: all three).
  api.get<{ Querystring: { affiliation?: string } }>('/user/repos', (req, reply) => {
    const me = st(req).login ?? '';
    const asked = (req.query.affiliation ?? 'owner,collaborator,organization_member').split(',').map((a) => a.trim());
    const inOrg = (org: string): boolean => cur.world.orgs.get(org)?.teams.some((t) => t.members.includes(me)) === true;
    const mine = cur.world.repos.filter(
      (r) =>
        (asked.includes('owner') && r.org === me) ||
        (asked.includes('collaborator') && r.collaborators.includes(me)) ||
        (asked.includes('organization_member') && inOrg(r.org)),
    );
    const ctx = ctxOf(req);
    return paginate(req, reply, mine, st(req).pageCap).map((r) => repoJson(ctx, r));
  });
};

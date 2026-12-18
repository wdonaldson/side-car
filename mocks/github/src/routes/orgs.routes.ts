import { paginate } from '../paginate.js';
import { repoJson, teamJson, userJson } from '../shapes.js';
import type { RouteGroup } from './context.js';

export const orgsRoutes: RouteGroup = (api, d) => {
  const { cur, st, ctxOf, notFound } = d;
  api.get<{ Params: { org: string } }>('/orgs/:org/repos', (req, reply) => {
    if (!cur.world.orgs.has(req.params.org)) return notFound(reply);
    const ctx = ctxOf(req);
    return paginate(req, reply, cur.world.repos.filter((r) => r.org === req.params.org), st(req).pageCap).map((r) => repoJson(ctx, r));
  });

  api.get<{ Params: { org: string } }>('/orgs/:org/teams', (req, reply) => {
    const org = cur.world.orgs.get(req.params.org);
    if (!org) return notFound(reply);
    const ctx = ctxOf(req);
    return paginate(req, reply, org.teams, st(req).pageCap).map((t) => teamJson(ctx, org, t));
  });

  api.get<{ Params: { org: string; slug: string } }>('/orgs/:org/teams/:slug', (req, reply) => {
    const org = cur.world.orgs.get(req.params.org);
    const team = org?.teams.find((t) => t.slug === req.params.slug);
    return org && team ? teamJson(ctxOf(req), org, team) : notFound(reply);
  });

  api.get<{ Params: { org: string; slug: string } }>('/orgs/:org/teams/:slug/members', (req, reply) => {
    const team = cur.world.orgs.get(req.params.org)?.teams.find((t) => t.slug === req.params.slug);
    if (!team) return notFound(reply);
    const ctx = ctxOf(req);
    return paginate(req, reply, team.members, st(req).pageCap).map((l) => userJson(ctx, l));
  });
};

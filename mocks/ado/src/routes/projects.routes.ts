import { continuation, topSkip } from '../paging.js';
import { projectJson, teamJson, teamMemberJson } from '../shapes.js';
import type { WorldProject } from '../world.js';
import type { RouteGroup } from './context.js';

export const projectsRoutes: RouteGroup = (d) => {
  const { route, list, cur, st, fail, notFound } = d;
  // --- projects and teams
  route('/projects', ({ req, reply, ctx, cap }) => {
    const page = continuation(req, reply, cur.world.projects, cap);
    return list(page.map((p) => projectJson(ctx, p)));
  }, { orgOnly: true });
  const projectOf = (key: string | undefined): WorldProject | undefined => (key === undefined ? undefined : cur.world.project(key));
  route('/projects/:projectId', ({ params, reply, ctx }) => {
    const p = projectOf(params['projectId']);
    return p ? projectJson(ctx, p) : fail(reply, 404, `TF200016: The following project does not exist: ${params['projectId']}.`, 'ProjectDoesNotExistWithNameException');
  }, { orgOnly: true });
  route('/projects/:projectId/teams', ({ params, reply, req, ctx, cap, q }) => {
    const p = projectOf(params['projectId']);
    if (!p) return fail(reply, 404, `TF200016: The following project does not exist: ${params['projectId']}.`, 'ProjectDoesNotExistWithNameException');
    // `$mine=true`: only the teams the caller belongs to.
    const me = st(req).login;
    const teams = q['$mine'] === 'true' ? p.teams.filter((t) => me !== undefined && t.members.includes(me)) : p.teams;
    return list(topSkip(req, teams, cap).map((t) => teamJson(ctx, p, t)));
  }, { orgOnly: true });
  const teamOf = (params: Record<string, string>): { p: WorldProject; t: WorldProject['teams'][number] } | undefined => {
    const p = projectOf(params['projectId']);
    const t = p?.teams.find((x) => x.id === params['teamId'] || x.name.toLowerCase() === (params['teamId'] ?? '').toLowerCase());
    return p && t ? { p, t } : undefined;
  };
  route('/projects/:projectId/teams/:teamId', ({ params, reply, ctx }) => {
    const f = teamOf(params);
    return f ? teamJson(ctx, f.p, f.t) : notFound(reply, `The team "${params['teamId']}"`);
  }, { orgOnly: true });
  route('/projects/:projectId/teams/:teamId/members', ({ params, reply, req, ctx, cap }) => {
    const f = teamOf(params);
    return f ? list(topSkip(req, f.t.members, cap).map((m) => teamMemberJson(ctx, m))) : notFound(reply, `The team "${params['teamId']}"`);
  }, { orgOnly: true });
};

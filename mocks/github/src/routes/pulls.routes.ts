import { paginate } from '../paginate.js';
import { commitJson, fileJson, issueCommentJson, prJson, reviewCommentJson, reviewJson, teamJson, userJson } from '../shapes.js';
import type { RouteGroup, RepoParams, PrParams } from './context.js';

export const pullsRoutes: RouteGroup = (api, d) => {
  const { cur, st, ctxOf, notFound, repoOf, prOf } = d;
  api.get<RepoParams & { Querystring: { state?: string; sort?: string; direction?: string; base?: string } }>('/repos/:owner/:repo/pulls', (req, reply) => {
    const repo = repoOf(req.params);
    if (!repo) return notFound(reply);
    const { state = 'open', sort = 'created', direction = 'desc', base } = req.query;
    const key = sort === 'updated' ? 'updatedAt' : 'createdAt';
    const prs = repo.prs
      .filter((p) => (state === 'all' ? true : p.state === state) && (base === undefined || p.baseRef === base))
      .sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : a.number - b.number) * (direction === 'asc' ? 1 : -1));
    const ctx = ctxOf(req);
    return paginate(req, reply, prs, st(req).pageCap).map((p) => prJson(ctx, repo, p, false));
  });

  api.get<PrParams>('/repos/:owner/:repo/pulls/:number', (req, reply) => {
    const f = prOf(req.params);
    return f ? prJson(ctxOf(req), f.repo, f.pr, true) : notFound(reply);
  });

  api.get<PrParams>('/repos/:owner/:repo/pulls/:number/files', (req, reply) => {
    const f = prOf(req.params);
    if (!f) return notFound(reply);
    const ctx = ctxOf(req);
    return paginate(req, reply, f.pr.files, st(req).pageCap).map((x) => fileJson(ctx, f.repo, f.pr, x));
  });

  api.get<PrParams>('/repos/:owner/:repo/pulls/:number/commits', (req, reply) => {
    const f = prOf(req.params);
    if (!f) return notFound(reply);
    const ctx = ctxOf(req);
    const commits = f.pr.commitMessages.map((message, i) => ({ message, i }));
    return paginate(req, reply, commits, st(req).pageCap).map((x) => commitJson(ctx, f.repo, f.pr, x.message, x.i));
  });

  api.get<PrParams>('/repos/:owner/:repo/pulls/:number/reviews', (req, reply) => {
    const f = prOf(req.params);
    if (!f) return notFound(reply);
    const ctx = ctxOf(req);
    return paginate(req, reply, f.pr.reviews, st(req).pageCap).map((x) => reviewJson(ctx, f.repo, f.pr, x));
  });

  api.get<PrParams>('/repos/:owner/:repo/pulls/:number/comments', (req, reply) => {
    const f = prOf(req.params);
    if (!f) return notFound(reply);
    const ctx = ctxOf(req);
    return paginate(req, reply, f.pr.reviewComments, st(req).pageCap).map((x) => reviewCommentJson(ctx, f.repo, f.pr, x));
  });

  api.get<PrParams>('/repos/:owner/:repo/pulls/:number/requested_reviewers', (req, reply) => {
    const f = prOf(req.params);
    const org = f && cur.world.orgs.get(f.repo.org);
    if (!f || !org) return notFound(reply);
    const ctx = ctxOf(req);
    return {
      users: f.pr.requestedReviewers.map((l) => userJson(ctx, l)),
      teams: f.pr.requestedTeams.flatMap((slug) => {
        const t = org.teams.find((x) => x.slug === slug);
        return t ? [teamJson(ctx, org, t)] : [];
      }),
    };
  });

  api.get<PrParams>('/repos/:owner/:repo/issues/:number/comments', (req, reply) => {
    const f = prOf(req.params);
    if (!f) return notFound(reply);
    const ctx = ctxOf(req);
    return paginate(req, reply, f.pr.issueComments, st(req).pageCap).map((x) => issueCommentJson(ctx, f.repo, f.pr, x));
  });
};

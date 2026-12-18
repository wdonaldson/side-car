import { paginate } from '../paginate.js';
import { checkRunJson, statusJson } from '../shapes.js';
import type { RouteGroup } from './context.js';

export const checksRoutes: RouteGroup = (api, d) => {
  const { cur, st, ctxOf, notFound, unimplemented, repoOf } = d;
  // The ref may hold slashes (a branch name), so match the tail by hand.
  api.get<{ Params: { owner: string; repo: string; '*': string } }>('/repos/:owner/:repo/commits/*', (req, reply) => {
    const tail = req.params['*'];
    const repo = repoOf(req.params);
    if (tail.endsWith('/status')) {
      if (!repo) return notFound(reply);
      const pr = cur.world.prForRef(repo, tail.slice(0, -'/status'.length));
      const ctx = ctxOf(req);
      const all = pr?.statuses ?? [];
      const rank: Record<string, number> = { failure: 3, error: 3, pending: 2, success: 1 };
      const worst = all.reduce((w, x) => ((rank[x.state] ?? 0) > (rank[w] ?? 0) ? x.state : w), 'success');
      const state = all.length === 0 ? 'pending' : worst === 'error' ? 'failure' : worst;
      const page = paginate(req, reply, all, st(req).pageCap);
      return { state, total_count: all.length, sha: pr?.headSha ?? tail.slice(0, -'/status'.length), statuses: pr ? page.map((x) => statusJson(ctx, repo, pr, x)) : [] };
    }
    if (!tail.endsWith('/check-runs')) return unimplemented(req, reply);
    if (!repo) return notFound(reply);
    const pr = cur.world.prForRef(repo, tail.slice(0, -'/check-runs'.length));
    const ctx = ctxOf(req);
    const all = pr?.checks ?? [];
    const runs = paginate(req, reply, all, st(req).pageCap);
    return { total_count: all.length, check_runs: pr ? runs.map((c) => checkRunJson(ctx, repo, pr, c)) : [] };
  });
};

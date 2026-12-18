import { paginate } from '../paginate.js';
import { searchPullRequests } from '../search.js';
import { searchItemJson } from '../shapes.js';
import type { RouteGroup } from './context.js';

export const searchRoutes: RouteGroup = (api, d) => {
  const { cur, st, ctxOf, fail } = d;
  // Pull requests by qualifier. The search API has its own, smaller allowance on GitHub; the mock counts it with the rest.
  api.get<{ Querystring: { q?: string; sort?: string; order?: string } }>('/search/issues', (req, reply) => {
    const found = searchPullRequests(cur.world, req.query.q ?? '', st(req).login ?? '');
    if ('error' in found) return fail(reply, 422, 'Validation Failed', { errors: [{ message: found.error, resource: 'Search', field: 'q', code: 'invalid' }] });
    const dir = req.query.order === 'asc' ? 1 : -1;
    const hits = [...found.hits].sort((a, b) => (Date.parse(a.pr.updatedAt) - Date.parse(b.pr.updatedAt) || a.pr.id - b.pr.id) * dir);
    const ctx = ctxOf(req);
    const items = paginate(req, reply, hits, st(req).pageCap).map((h) => searchItemJson(ctx, h.repo, h.pr));
    return { total_count: hits.length, incomplete_results: false, items };
  });
};

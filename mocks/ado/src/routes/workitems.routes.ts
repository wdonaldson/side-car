import { workItemJson } from '../shapes.js';
import type { RouteGroup } from './context.js';

export const workitemsRoutes: RouteGroup = (d) => {
  const { route, list, fail, projectsOf } = d;
  // --- work items: a batch read by id
  route('/wit/workitems', ({ q, reply, ctx, project }) => {
    const ids = (q['ids'] ?? '').split(',').filter((x) => x !== '').map(Number);
    if (ids.length === 0 || ids.some((n) => !Number.isInteger(n))) return fail(reply, 400, 'The ids query parameter must list work item ids.', 'ArgumentException');
    if (ids.length > 200) return fail(reply, 400, 'VS403474: At most 200 work items can be read in one request.', 'ArgumentException');
    const fields = q['fields']?.split(',');
    const known = new Map(projectsOf(project).flatMap((p) => p.workItems).map((w) => [w.id, w]));
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length > 0 && q['errorPolicy'] !== 'omit') return fail(reply, 404, `TF401232: Work item ${missing[0]} does not exist, or you do not have permissions to read it.`, 'WorkItemDoesNotExistException');
    return list(ids.map((id) => (known.has(id) ? workItemJson(ctx, known.get(id) as never, fields) : null)));
  });
};

import { repoJson } from '../shapes.js';
import type { RouteGroup } from './context.js';

export const reposRoutes: RouteGroup = (d) => {
  const { route, list, cur, fail, noRepo, repoIn } = d;
  // --- repositories, items
  route('/git/repositories', ({ project, ctx }) => {
    const repos = (project ? [project] : cur.world.projects).flatMap((p) => p.repos);
    return list(repos.map((r) => repoJson(ctx, r)));
  });
  route('/git/repositories/:repo', ({ project, params, reply, ctx }) => {
    const r = repoIn(project, params['repo']);
    return r ? repoJson(ctx, r) : noRepo(reply, params['repo'] ?? '');
  });
  route('/git/repositories/:repo/items', ({ project, params, reply, ctx, q, req }) => {
    const r = repoIn(project, params['repo']);
    if (!r) return noRepo(reply, params['repo'] ?? '');
    const path = q['path'] ?? q['scopePath'] ?? '/';
    const rel = path.replace(/^\//, '');
    // A request for a PR's source (its branch or one of its commits) reads that PR's own files first; any other version reads the repo's.
    const version = q['versionDescriptor.version'];
    const atSource = version === undefined ? undefined : r.prs.find((p) => p.sourceRefName === `refs/heads/${version.replace(/^refs\/heads\//, '')}` || p.iterations.some((i) => i.sourceCommit === version));
    const text = atSource?.headFiles.get(rel) ?? r.files.get(rel);
    if (text === undefined) return fail(reply, 404, `TF401174: The item ${path} could not be found in the repository ${r.name}.`, 'GitItemNotFoundException');
    if (q['download'] === 'true' || q['$format'] === 'octetStream') return reply.type('application/octet-stream').send(Buffer.from(text, 'utf8'));
    if (q['$format'] === 'text' || String(req.headers.accept ?? '').includes('text/plain')) return reply.type('text/plain; charset=utf-8').send(text);
    const commitId = r.prs[0]?.iterations[0]?.targetCommit ?? '0'.repeat(40);
    return {
      objectId: Buffer.from(path).toString('hex').padEnd(40, '0').slice(0, 40), gitObjectType: 'blob', commitId, path: `/${path.replace(/^\//, '')}`,
      isFolder: false, ...(q['includeContent'] === 'true' ? { content: text } : {}),
      url: `${ctx.base}/${cur.world.org}/${r.project.id}/_apis/git/repositories/${r.id}/items?path=${encodeURIComponent(path)}`,
    };
  });
};

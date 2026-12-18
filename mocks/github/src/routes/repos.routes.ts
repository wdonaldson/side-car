import { protectionJson, repoJson, ruleJsons } from '../shapes.js';
import type { RouteGroup, RepoParams } from './context.js';

export const reposRoutes: RouteGroup = (api, d) => {
  const { ctxOf, fail, notFound, unimplemented, repoOf } = d;
  api.get<RepoParams>('/repos/:owner/:repo', (req, reply) => {
    const repo = repoOf(req.params);
    return repo ? repoJson(ctxOf(req), repo) : notFound(reply);
  });

  // Classic branch protection: only a repo admin sees it (403 otherwise), and a branch without any answers 404.
  api.get<{ Params: { owner: string; repo: string; '*': string } }>('/repos/:owner/:repo/branches/*', (req, reply) => {
    const tail = req.params['*'];
    if (!tail.endsWith('/protection')) return unimplemented(req, reply);
    const repo = repoOf(req.params);
    if (!repo) return notFound(reply);
    if (repo.protectionHidden) return fail(reply, 403, 'Resource not accessible by personal access token');
    if (repo.protection === null || repo.protection.branch !== tail.slice(0, -'/protection'.length)) return fail(reply, 404, 'Branch not protected');
    return protectionJson(ctxOf(req), repo);
  });

  // The rules rulesets put on a branch: readable by anyone who can read the repo.
  api.get<{ Params: { owner: string; repo: string; '*': string } }>('/repos/:owner/:repo/rules/branches/*', (req, reply) => {
    const repo = repoOf(req.params);
    if (!repo) return notFound(reply);
    return ruleJsons(repo, req.params['*']);
  });

  api.get<{ Params: { owner: string; repo: string; '*': string } }>('/repos/:owner/:repo/contents/*', (req, reply) => {
    const repo = repoOf(req.params);
    const path = req.params['*'];
    // A request for a PR's head (its sha or its branch) reads that PR's own files first; any other ref reads the repo's.
    const ref = (req.query as { ref?: string }).ref;
    const atHead = ref === undefined ? undefined : repo?.prs.find((p) => p.headSha === ref || p.headRef === ref);
    const text = atHead?.headFiles.get(path) ?? repo?.files.get(path);
    if (!repo || text === undefined) return notFound(reply);
    if (String(req.headers.accept ?? '').includes('application/vnd.github.raw')) {
      return reply.type('text/plain; charset=utf-8').send(text);
    }
    const ctx = ctxOf(req);
    const bytes = Buffer.from(text, 'utf8');
    return {
      type: 'file',
      encoding: 'base64',
      size: bytes.length,
      name: path.split('/').pop(),
      path,
      content: (bytes.toString('base64').match(/.{1,60}/g) ?? []).join('\n') + '\n',
      sha: bytes.length.toString(16).padStart(40, '0'),
      url: `${ctx.api}/repos/${repo.fullName}/contents/${path}`,
      html_url: `${ctx.web}/${repo.fullName}/blob/${repo.defaultBranch}/${path}`,
      download_url: `${ctx.web}/${repo.fullName}/raw/${repo.defaultBranch}/${path}`,
    };
  });
};

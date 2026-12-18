import { continuation, topSkip, topSkipWindow } from '../paging.js';
import { changeJson, commentJson, commitJson, identityJson, iterationJson, prJson, reviewerJson, threadJson } from '../shapes.js';
import type { WorldPr, WorldRepo } from '../world.js';
import { type WriteCall, writeHandlers } from '../writes.js';
import type { Call, Q, RouteGroup } from './context.js';

const PR_STATUSES = ['active', 'abandoned', 'completed', 'all'];

export const pullsRoutes: RouteGroup = (d) => {
  const { route, list, cur, st, fail, notFound, noPr, noRepo, repoIn, clock } = d;
  // --- pull requests
  /** `searchCriteria.minTime` and `maxTime` on the creation date, or on the closing date with `queryTimeRangeType=closed`. */
  const inRange = (pr: WorldPr, q: Q): boolean => {
    const min = q['searchCriteria.minTime'];
    const max = q['searchCriteria.maxTime'];
    if (min === undefined && max === undefined) return true;
    const closed = q['searchCriteria.queryTimeRangeType'] === 'closed';
    const at = Date.parse(closed ? (pr.closedDate ?? '') : pr.creationDate);
    if (Number.isNaN(at)) return false;
    return (min === undefined || at >= Date.parse(min)) && (max === undefined || at <= Date.parse(max));
  };
  const prList = (call: Call, repo?: WorldRepo): unknown => {
    const { project, q, ctx, reply, req, cap } = call;
    const status = q['searchCriteria.status'] ?? 'active';
    if (!PR_STATUSES.includes(status)) return fail(reply, 400, `The value "${status}" is not valid for searchCriteria.status.`, 'ArgumentException');
    const scope = repo ? repo.prs.map((pr) => ({ pr, repo })) : cur.world.allPrs(project);
    const rows = scope
      .filter(({ pr }) => status === 'all' || pr.status === status)
      .filter(({ pr }) => q['searchCriteria.creatorId'] === undefined || cur.world.identities.get(pr.createdBy)?.id === q['searchCriteria.creatorId'])
      .filter(({ pr }) => q['searchCriteria.reviewerId'] === undefined || pr.reviewers.some((r) => r.id === q['searchCriteria.reviewerId']))
      .filter(({ pr }) => q['searchCriteria.sourceRefName'] === undefined || pr.sourceRefName === q['searchCriteria.sourceRefName'])
      .filter(({ pr }) => q['searchCriteria.targetRefName'] === undefined || pr.targetRefName === q['searchCriteria.targetRefName'])
      .filter(({ repo: r }) => q['searchCriteria.repositoryId'] === undefined || r.id === q['searchCriteria.repositoryId'])
      .filter(({ pr }) => inRange(pr, q))
      .sort((a, b) => (a.pr.creationDate < b.pr.creationDate ? 1 : a.pr.creationDate > b.pr.creationDate ? -1 : b.pr.id - a.pr.id));
    return list(topSkip(req, rows, cap).map(({ pr, repo: r }) => prJson(ctx, r, pr)));
  };
  route('/git/pullRequests', (c) => prList(c));
  route('/git/repositories/:repo/pullRequests', (c) => {
    const r = repoIn(c.project, c.params['repo']);
    return r ? prList(c, r) : noRepo(c.reply, c.params['repo'] ?? '');
  });

  /** Finds a PR by id, within a repo when the URL names one. Sends the 404 itself when it cannot. */
  const prOf = (c: Call): { repo: WorldRepo; pr: WorldPr } | undefined => {
    const id = Number(c.params['prId']);
    if (c.params['repo'] !== undefined) {
      const r = repoIn(c.project, c.params['repo']);
      if (!r) return void noRepo(c.reply, c.params['repo']);
      const pr = r.prs.find((x) => x.id === id);
      return pr ? { repo: r, pr } : void noPr(c.reply);
    }
    const found = cur.world.allPrs(c.project).find((x) => x.pr.id === id);
    return found ? { repo: found.repo, pr: found.pr } : void noPr(c.reply);
  };
  const pr = (suffix: string, handler: (c: Call, f: { repo: WorldRepo; pr: WorldPr }) => unknown): void => {
    route(`/git/repositories/:repo/pullRequests/:prId${suffix}`, (c) => { const f = prOf(c); return f ? handler(c, f) : undefined; });
    if (suffix === '') route('/git/pullRequests/:prId', (c) => { const f = prOf(c); return f ? handler(c, f) : undefined; });
  };

  // --- writes: each changes the world, so the next read sees it
  const wh = writeHandlers({
    world: () => cur.world,
    git: () => cur.git,
    now: () => new Date(clock.now()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    login: (req) => st(req).login ?? '',
    fail,
  });
  const PR_BASE = '/git/repositories/:repo/pullRequests/:prId';
  const write = (method: 'post' | 'put' | 'patch' | 'delete', suffix: string, handler: (c: WriteCall) => unknown): void => {
    const run = (c: Call): unknown => {
      const f = prOf(c);
      return f ? handler({ req: c.req, reply: c.reply, ctx: c.ctx, repo: f.repo, pr: f.pr, params: c.params }) : undefined;
    };
    route(`${PR_BASE}${suffix}`, run, {}, method);
    if (suffix === '') route('/git/pullRequests/:prId', run, {}, method);
  };
  write('post', '/threads', wh.createThread);
  write('patch', '/threads/:threadId', wh.updateThread);
  write('post', '/threads/:threadId/comments', wh.createComment);
  write('patch', '/threads/:threadId/comments/:commentId', wh.updateComment);
  write('post', '/reviewers', wh.addReviewers);
  write('put', '/reviewers/:reviewerId', wh.putReviewer);
  write('delete', '/reviewers/:reviewerId', wh.deleteReviewer);
  write('patch', '', wh.updatePr);

  pr('', (c, f) => prJson(c.ctx, f.repo, f.pr));
  pr('/reviewers', (c, f) => list(f.pr.reviewers.map((r) => reviewerJson(c.ctx, f.repo.project, f.pr, r, f.repo))));
  route('/git/repositories/:repo/pullRequests/:prId/reviewers/:reviewerId', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const r = f.pr.reviewers.find((x) => x.id === c.params['reviewerId']);
    return r ? reviewerJson(c.ctx, f.repo.project, f.pr, r, f.repo) : notFound(c.reply, `The reviewer "${c.params['reviewerId']}"`);
  });
  pr('/statuses', (c, f) => list(f.pr.statuses.map((x, i) => ({
    id: i + 1, state: x.state, description: x.name, context: { name: x.name, genre: x.genre }, creationDate: x.createdDate, updatedDate: x.createdDate,
    createdBy: identityJson(c.ctx, f.pr.createdBy), targetUrl: `https://mock.invalid/status/${i + 1}`,
  }))));
  pr('/workitems', (c, f) => list(f.pr.workItems.map((id) => ({ id: String(id), url: `${c.ctx.base}/${cur.world.org}/_apis/wit/workItems/${id}` }))));

  route('/git/repositories/:repo/pullRequests/:prId/commits', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const rows = f.pr.commitMessages.map((message, i) => ({ message, i }));
    return list(continuation(c.req, c.reply, rows, c.cap).map((x) => commitJson(c.ctx, f.repo, f.pr, x.message, x.i)));
  });

  pr('/iterations', (c, f) => list(f.pr.iterations.map((it) => iterationJson(c.ctx, f.repo, f.pr, it))));
  const iterationOf = (c: Call, f: { pr: WorldPr }) => f.pr.iterations.find((x) => x.id === Number(c.params['iterId']));
  route('/git/repositories/:repo/pullRequests/:prId/iterations/:iterId', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const it = iterationOf(c, f);
    return it ? iterationJson(c.ctx, f.repo, f.pr, it) : notFound(c.reply, `The iteration ${c.params['iterId']}`);
  });
  route('/git/repositories/:repo/pullRequests/:prId/iterations/:iterId/changes', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const it = iterationOf(c, f);
    if (!it) return notFound(c.reply, `The iteration ${c.params['iterId']}`);
    const { top, skip } = topSkipWindow(c.req, c.cap);
    // `$compareTo=k` (k between 1 and this iteration): what iterations k+1 to this one changed, each path once. Without it, this iteration's own list.
    const compareTo = Number((c.req.query as Record<string, string | undefined>)['$compareTo'] ?? 0);
    const changes = compareTo > 0 && compareTo < it.id
      ? [...new Map(f.pr.iterations.filter((x) => x.id > compareTo && x.id <= it.id).flatMap((x) => x.changes).map((ch) => [ch.path, ch])).values()]
      : it.changes;
    const more = skip + top < changes.length;
    return { changeEntries: changes.slice(skip, skip + top).map(changeJson), nextSkip: more ? skip + top : 0, nextTop: more ? top : 0 };
  });

  pr('/threads', (c, f) => list(f.pr.threads.map((t) => threadJson(c.ctx, f.repo, f.pr, t))));
  const threadOf = (c: Call, f: { pr: WorldPr }) => f.pr.threads.find((x) => x.id === Number(c.params['threadId']));
  route('/git/repositories/:repo/pullRequests/:prId/threads/:threadId', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const t = threadOf(c, f);
    return t ? threadJson(c.ctx, f.repo, f.pr, t) : notFound(c.reply, `The thread ${c.params['threadId']}`);
  });
  route('/git/repositories/:repo/pullRequests/:prId/threads/:threadId/comments', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const t = threadOf(c, f);
    return t ? list(t.comments.map((x) => commentJson(c.ctx, f.repo, f.pr, t, x))) : notFound(c.reply, `The thread ${c.params['threadId']}`);
  });
  route('/git/repositories/:repo/pullRequests/:prId/threads/:threadId/comments/:commentId', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const t = threadOf(c, f);
    const cm = t?.comments.find((x) => x.id === Number(c.params['commentId']));
    return t && cm ? commentJson(c.ctx, f.repo, f.pr, t, cm) : notFound(c.reply, `The comment ${c.params['commentId']}`);
  });
};

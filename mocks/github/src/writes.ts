import { createHash } from 'node:crypto';
import type { GitStore } from '@prdash/mock-shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prJson, issueCommentJson, reviewCommentJson, reviewJson, type Ctx } from './shapes.js';
import type { World, WorldPr, WorldRepo } from './world.js';

/**
 * The write endpoints the connector uses: comments, replies, reviews (votes), requested reviewers, merge, close and
 * reopen. They change the world in place, so a later read sees the result. Auth, rate limits and faults are the
 * server's, applied to every request alike before a handler runs. Error bodies and statuses follow GitHub's, as far
 * as the docs say; wording is an approximation, not a recording.
 */

export interface WriteDeps {
  world(): World;
  git(): GitStore | undefined;
  /** The mock clock as `YYYY-MM-DDTHH:MM:SSZ`. */
  now(): string;
  login(req: FastifyRequest): string;
  ctxOf(req: FastifyRequest): Ctx;
  fail(reply: FastifyReply, status: number, message: string, extra?: Record<string, unknown>): FastifyReply;
}

type Body = Record<string, unknown>;
const bodyOf = (req: FastifyRequest): Body => (typeof req.body === 'object' && req.body !== null && !Array.isArray(req.body) ? (req.body as Body) : {});
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : undefined);

const REVIEW_EVENTS: Record<string, string> = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' };

type Num = { Params: { owner: string; repo: string; number: string } };

export function registerWrites(api: FastifyInstance, d: WriteDeps): void {
  const find = (p: Num['Params']): { repo: WorldRepo; pr: WorldPr } | undefined => {
    const repo = d.world().repo(p.owner, p.repo);
    const pr = repo?.prs.find((x) => String(x.number) === p.number);
    return repo && pr ? { repo, pr } : undefined;
  };
  const invalid = (reply: FastifyReply, resource: string, field: string, code: string, message = 'Validation Failed'): FastifyReply =>
    d.fail(reply, 422, message, { errors: [{ resource, field, code }] });
  const touch = (pr: WorldPr): void => { pr.updatedAt = d.now(); };
  const rootOf = (pr: WorldPr, id: number): WorldPr['reviewComments'][number] | undefined => {
    let cur = pr.reviewComments.find((c) => c.id === id);
    for (let next = pr.reviewComments.find((c) => c.id === cur?.replyTo); next; next = pr.reviewComments.find((c) => c.id === cur?.replyTo)) cur = next;
    return cur;
  };

  const addReview = (pr: WorldPr, user: string, state: string, body: string): WorldPr['reviews'][number] => {
    const review = { id: d.world().nextId(), user, state, body, submittedAt: d.now(), commitSha: pr.headSha };
    pr.reviews.push(review);
    // Reviewing answers a request for a review.
    pr.requestedReviewers = pr.requestedReviewers.filter((l) => l !== user);
    touch(pr);
    return review;
  };

  api.post<Num>('/repos/:owner/:repo/issues/:number/comments', (req, reply) => {
    const f = find(req.params);
    if (!f) return d.fail(reply, 404, 'Not Found');
    const body = text(bodyOf(req)['body']);
    if (body === undefined) return invalid(reply, 'IssueComment', 'body', 'missing_field');
    const c = { id: d.world().nextId(), user: d.login(req), body, createdAt: d.now() };
    f.pr.issueComments.push(c);
    touch(f.pr);
    return reply.code(201).send(issueCommentJson(d.ctxOf(req), f.repo, f.pr, c));
  });

  const reply_ = (req: FastifyRequest, reply: FastifyReply, f: { repo: WorldRepo; pr: WorldPr }, to: number, body: string): FastifyReply => {
    const parent = rootOf(f.pr, to);
    if (!parent) return invalid(reply, 'PullRequestReviewComment', 'in_reply_to', 'invalid', 'Validation Failed');
    const c = { id: d.world().nextId(), user: d.login(req), body, path: parent.path, line: parent.line, createdAt: d.now(), replyTo: parent.id, resolved: false, outdated: false };
    f.pr.reviewComments.push(c);
    touch(f.pr);
    return reply.code(201).send(reviewCommentJson(d.ctxOf(req), f.repo, f.pr, c));
  };

  api.post<Num>('/repos/:owner/:repo/pulls/:number/comments', (req, reply) => {
    const f = find(req.params);
    if (!f) return d.fail(reply, 404, 'Not Found');
    const b = bodyOf(req);
    const body = text(b['body']);
    if (body === undefined) return invalid(reply, 'PullRequestReviewComment', 'body', 'missing_field');
    if (typeof b['in_reply_to'] === 'number') return reply_(req, reply, f, b['in_reply_to'], body);
    const path = text(b['path']);
    const line = b['line'];
    if (path === undefined) return invalid(reply, 'PullRequestReviewComment', 'path', 'missing_field');
    if (typeof line !== 'number' || !Number.isInteger(line) || line < 1) return invalid(reply, 'PullRequestReviewComment', 'line', 'missing_field');
    if (!f.pr.files.some((x) => x.filename === path)) return invalid(reply, 'PullRequestReviewComment', 'path', 'invalid', 'Validation Failed');
    // A comment on its own opens a one-comment review, as the service does.
    const user = d.login(req);
    const review = addReview(f.pr, user, 'COMMENTED', '');
    const c = { id: d.world().nextId(), reviewId: review.id, user, body, path, line, createdAt: d.now(), resolved: false, outdated: false };
    f.pr.reviewComments.push(c);
    return reply.code(201).send(reviewCommentJson(d.ctxOf(req), f.repo, f.pr, c));
  });

  api.post<{ Params: Num['Params'] & { id: string } }>('/repos/:owner/:repo/pulls/:number/comments/:id/replies', (req, reply) => {
    const f = find(req.params);
    if (!f) return d.fail(reply, 404, 'Not Found');
    const body = text(bodyOf(req)['body']);
    if (body === undefined) return invalid(reply, 'PullRequestReviewComment', 'body', 'missing_field');
    if (!f.pr.reviewComments.some((c) => String(c.id) === req.params.id)) return d.fail(reply, 404, 'Not Found');
    return reply_(req, reply, f, Number(req.params.id), body);
  });

  api.post<Num>('/repos/:owner/:repo/pulls/:number/reviews', (req, reply) => {
    const f = find(req.params);
    if (!f) return d.fail(reply, 404, 'Not Found');
    const b = bodyOf(req);
    const event = text(b['event']);
    const state = event === undefined ? undefined : REVIEW_EVENTS[event];
    if (state === undefined) return invalid(reply, 'PullRequestReview', 'event', 'invalid', 'Unprocessable Entity: the mock holds no pending reviews; send event APPROVE, REQUEST_CHANGES or COMMENT.');
    const user = d.login(req);
    if (state !== 'COMMENTED' && user === f.pr.author) {
      return invalid(reply, 'PullRequestReview', 'user', 'custom', `Can not ${state === 'APPROVED' ? 'approve' : 'request changes on'} your own pull request`);
    }
    const body = typeof b['body'] === 'string' ? b['body'] : '';
    const inline = Array.isArray(b['comments']) ? (b['comments'] as Body[]) : [];
    if (state !== 'APPROVED' && body.trim() === '' && inline.length === 0) return invalid(reply, 'PullRequestReview', 'body', 'missing_field', 'Unprocessable Entity: Review body is required');
    for (const c of inline) {
      if (text(c['path']) === undefined || text(c['body']) === undefined || typeof c['line'] !== 'number') return invalid(reply, 'PullRequestReviewComment', 'comments', 'invalid');
      if (!f.pr.files.some((x) => x.filename === c['path'])) return invalid(reply, 'PullRequestReviewComment', 'path', 'invalid');
    }
    const review = addReview(f.pr, user, state, body);
    for (const c of inline) {
      f.pr.reviewComments.push({
        id: d.world().nextId(), reviewId: review.id, user, body: c['body'] as string, path: c['path'] as string, line: c['line'] as number,
        createdAt: review.submittedAt, resolved: false, outdated: false,
      });
    }
    return reply.send(reviewJson(d.ctxOf(req), f.repo, f.pr, review));
  });

  const requested = (kind: 'add' | 'remove') => (req: FastifyRequest<Num>, reply: FastifyReply): FastifyReply => {
    const f = find(req.params);
    const org = f && d.world().orgs.get(f.repo.org);
    if (!f || !org) return d.fail(reply, 404, 'Not Found');
    const b = bodyOf(req);
    const users = strings(b['reviewers']) ?? [];
    const teams = strings(b['team_reviewers']) ?? [];
    if (users.length === 0 && teams.length === 0) return invalid(reply, 'PullRequest', 'reviewers', 'missing_field', 'Validation Failed: reviewers or team_reviewers is required');
    if (kind === 'add') {
      const unknown = users.filter((l) => !d.world().users.has(l));
      if (unknown.length > 0) return d.fail(reply, 422, `Reviews may only be requested from collaborators. One or more of the users or teams you specified is not a collaborator of the ${f.repo.fullName} repository.`);
      if (users.includes(f.pr.author)) return d.fail(reply, 422, 'Review cannot be requested from pull request author.');
      const missing = teams.filter((slug) => !org.teams.some((t) => t.slug === slug));
      if (missing.length > 0) return d.fail(reply, 422, `Could not resolve team "${missing[0] ?? ''}".`);
      for (const l of users) if (!f.pr.requestedReviewers.includes(l)) f.pr.requestedReviewers.push(l);
      for (const t of teams) if (!f.pr.requestedTeams.includes(t)) f.pr.requestedTeams.push(t);
    } else {
      f.pr.requestedReviewers = f.pr.requestedReviewers.filter((l) => !users.includes(l));
      f.pr.requestedTeams = f.pr.requestedTeams.filter((t) => !teams.includes(t));
    }
    touch(f.pr);
    return reply.code(kind === 'add' ? 201 : 200).send(prJson(d.ctxOf(req), f.repo, f.pr, true));
  };
  api.post<Num>('/repos/:owner/:repo/pulls/:number/requested_reviewers', requested('add'));
  api.delete<Num>('/repos/:owner/:repo/pulls/:number/requested_reviewers', requested('remove'));

  api.put<Num>('/repos/:owner/:repo/pulls/:number/merge', (req, reply) => {
    const f = find(req.params);
    if (!f) return d.fail(reply, 404, 'Not Found');
    const b = bodyOf(req);
    const method = text(b['merge_method']) ?? 'merge';
    if (!['merge', 'squash', 'rebase'].includes(method)) return invalid(reply, 'PullRequest', 'merge_method', 'invalid', 'Validation Failed');
    if (f.pr.state !== 'open' || f.pr.draft || !f.pr.mergeable) return d.fail(reply, 405, 'Pull Request is not mergeable');
    if (text(b['sha']) !== undefined && b['sha'] !== f.pr.headSha) return d.fail(reply, 409, 'Head branch was modified. Review and try the merge again.');
    const title = text(b['commit_title']) ?? (method === 'squash' ? `${f.pr.title} (#${f.pr.number})` : `Merge pull request #${f.pr.number} from ${f.repo.org}/${f.pr.headRef}`);
    const message = text(b['commit_message']) === undefined ? title : `${title}\n\n${String(b['commit_message'])}`;
    const git = d.git();
    let sha: string;
    if (git?.has(f.repo.fullName)) {
      const res = git.merge(f.repo.fullName, { base: f.pr.baseRef, head: f.pr.headRef, message, method: method as 'merge', at: new Date(Date.parse(d.now())) });
      if (!res.ok) return d.fail(reply, 405, 'Pull Request is not mergeable');
      sha = res.sha;
    } else {
      sha = createHash('sha1').update(`${f.repo.fullName}:${f.pr.number}:merge`).digest('hex');
    }
    f.pr.state = 'closed';
    f.pr.merged = true;
    f.pr.closedAt = d.now();
    f.pr.mergeCommitSha = sha;
    f.pr.mergedBy = d.login(req);
    touch(f.pr);
    return { sha, merged: true, message: 'Pull Request successfully merged' };
  });

  api.patch<Num>('/repos/:owner/:repo/pulls/:number', (req, reply) => {
    const f = find(req.params);
    if (!f) return d.fail(reply, 404, 'Not Found');
    const b = bodyOf(req);
    const state = b['state'];
    if (state !== undefined && state !== 'open' && state !== 'closed') return invalid(reply, 'PullRequest', 'state', 'invalid');
    if (state === 'open' && f.pr.merged) return d.fail(reply, 422, 'Validation Failed', { errors: [{ resource: 'PullRequest', code: 'custom', message: 'Pull request was merged and cannot be reopened.' }] });
    if (state === 'closed' && f.pr.state === 'open') {
      f.pr.state = 'closed';
      f.pr.closedAt = d.now();
    } else if (state === 'open' && f.pr.state === 'closed') {
      f.pr.state = 'open';
      f.pr.closedAt = null;
    }
    if (text(b['title']) !== undefined) f.pr.title = b['title'] as string;
    if (typeof b['body'] === 'string') f.pr.body = b['body'];
    touch(f.pr);
    return prJson(d.ctxOf(req), f.repo, f.pr, true);
  });
}

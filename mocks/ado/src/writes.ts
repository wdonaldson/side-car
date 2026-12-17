import type { GitStore } from '@prdash/mock-shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { POLICY_TYPES, evaluate } from './policies.js';
import { applicablePolicies, commentJson, prJson, reviewerJson, threadJson, type Ctx } from './shapes.js';
import type { Vote, World, WorldComment, WorldPr, WorldRepo, WorldReviewer, WorldThread } from './world.js';

/**
 * The write endpoints the connector uses: threads and comments, thread status (resolving), reviewers and votes,
 * and PR status (complete, abandon, reactivate). They change the world in place, so a later read sees the result;
 * auth, `api-version` and faults are the server's, applied before a handler runs. Statuses and messages follow the
 * service as far as the docs say; the wording is an approximation, not a recording.
 */

export interface WriteDeps {
  world(): World;
  git(): GitStore | undefined;
  /** The mock clock as `YYYY-MM-DDTHH:MM:SSZ`. */
  now(): string;
  login(req: FastifyRequest): string;
  fail(reply: FastifyReply, status: number, message: string, typeKey?: string): FastifyReply;
}

export interface WriteCall {
  req: FastifyRequest;
  reply: FastifyReply;
  ctx: Ctx;
  repo: WorldRepo;
  pr: WorldPr;
  params: Record<string, string>;
}

type Body = Record<string, unknown>;
const bodyOf = (req: FastifyRequest): Body => (typeof req.body === 'object' && req.body !== null && !Array.isArray(req.body) ? (req.body as Body) : {});
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/** Thread statuses by name, and by the number a client may send instead. */
export const THREAD_STATUSES = ['active', 'fixed', 'wontFix', 'closed', 'byDesign', 'pending'] as const;
const statusOf = (v: unknown): string | undefined => {
  if (typeof v === 'number') return THREAD_STATUSES[v - 1];
  return typeof v === 'string' && (THREAD_STATUSES as readonly string[]).includes(v) ? v : undefined;
};
const COMMENT_TYPES = ['unknown', 'text', 'codeChange', 'system'];
const commentTypeOf = (v: unknown): string => (typeof v === 'number' ? (COMMENT_TYPES[v] ?? 'text') : typeof v === 'string' && COMMENT_TYPES.includes(v) ? v : 'text');
const VOTES: readonly number[] = [10, 5, 0, -5, -10];
const MERGE_METHOD: Record<string, 'merge' | 'squash' | 'rebase'> = { noFastForward: 'merge', squash: 'squash', rebase: 'rebase', rebaseMerge: 'merge' };

const branchOf = (ref: string): string => ref.replace(/^refs\/heads\//, '');

export function writeHandlers(d: WriteDeps) {
  const bad = (reply: FastifyReply, message: string, key = 'ArgumentException'): FastifyReply => d.fail(reply, 400, message, key);
  const notFound = (reply: FastifyReply, what: string): FastifyReply => d.fail(reply, 404, `${what} was not found.`, 'ResourceNotFoundException');

  /**
   * What Azure DevOps itself leaves on a PR when a reviewer is added or votes: a closed thread with one system comment and the
   * thread's `properties`. Clients read when the PR last changed (and when a vote was cast) from it, so a mock without it would
   * hide a client that relies on it (ADR-0022). The wording is an approximation; the property names follow the fixture's vote thread.
   */
  const leaveSystemThread = (c: WriteCall, content: string, properties: Record<string, string>): void => {
    c.pr.threads.push({
      id: Math.max(0, ...c.pr.threads.map((t) => t.id)) + 1,
      status: 'closed',
      filePath: null,
      line: null,
      iteration: null,
      properties,
      comments: [{ id: 1, parentCommentId: 0, author: d.login(c.req), content, publishedDate: d.now(), commentType: 'system' }],
    });
  };
  const nameOf = (id: string, fallback: string): string => d.world().identityById(id)?.displayName ?? fallback;

  const threadIn = (c: WriteCall): WorldThread | undefined => c.pr.threads.find((t) => String(t.id) === c.params['threadId']);

  return {
    /** POST .../threads: a new thread, with its first comment. */
    createThread(c: WriteCall): unknown {
      const b = bodyOf(c.req);
      const first = Array.isArray(b['comments']) ? (b['comments'][0] as Body | undefined) : undefined;
      const content = text(first?.['content']);
      if (content === undefined) return bad(c.reply, 'A comment with content is required to start a thread.');
      const status = b['status'] === undefined ? 'active' : statusOf(b['status']);
      if (status === undefined) return bad(c.reply, `The thread status "${String(b['status'])}" is not valid. Known: ${THREAD_STATUSES.join(', ')}.`);
      const ctxt = typeof b['threadContext'] === 'object' && b['threadContext'] !== null ? (b['threadContext'] as Body) : undefined;
      const filePath = ctxt === undefined ? undefined : text(ctxt['filePath']);
      if (ctxt !== undefined && (filePath === undefined || !filePath.startsWith('/'))) return bad(c.reply, 'threadContext.filePath must be a path that starts with "/".');
      const start = ctxt?.['rightFileStart'] as Body | undefined;
      const line = typeof start?.['line'] === 'number' ? start['line'] : undefined;
      const now = d.now();
      const thread: WorldThread = {
        id: Math.max(0, ...c.pr.threads.map((t) => t.id)) + 1,
        status,
        filePath: filePath ?? null,
        line: filePath === undefined ? null : (line ?? null),
        iteration: c.pr.iterations.at(-1)?.id ?? null,
        properties: {},
        comments: [{ id: 1, parentCommentId: 0, author: d.login(c.req), content, publishedDate: now, commentType: commentTypeOf(first?.['commentType']) }],
      };
      c.pr.threads.push(thread);
      return threadJson(c.ctx, c.repo, c.pr, thread);
    },

    /** POST .../threads/{id}/comments: a reply. */
    createComment(c: WriteCall): unknown {
      const thread = threadIn(c);
      if (!thread) return notFound(c.reply, `The thread ${c.params['threadId']}`);
      const b = bodyOf(c.req);
      const content = text(b['content']);
      if (content === undefined) return bad(c.reply, 'The comment needs content.');
      const parent = typeof b['parentCommentId'] === 'number' ? b['parentCommentId'] : 0;
      if (parent !== 0 && !thread.comments.some((x) => x.id === parent)) return bad(c.reply, `The parent comment ${parent} is not in thread ${thread.id}.`);
      const comment: WorldComment = {
        id: Math.max(0, ...thread.comments.map((x) => x.id)) + 1, parentCommentId: parent, author: d.login(c.req), content, publishedDate: d.now(), commentType: commentTypeOf(b['commentType']),
      };
      thread.comments.push(comment);
      return commentJson(c.ctx, c.repo, c.pr, thread, comment);
    },

    /** PATCH .../threads/{id}: its status; `fixed` or `closed` is how a thread is resolved. */
    updateThread(c: WriteCall): unknown {
      const thread = threadIn(c);
      if (!thread) return notFound(c.reply, `The thread ${c.params['threadId']}`);
      const b = bodyOf(c.req);
      if (b['status'] !== undefined) {
        const status = statusOf(b['status']);
        if (status === undefined) return bad(c.reply, `The thread status "${String(b['status'])}" is not valid. Known: ${THREAD_STATUSES.join(', ')}.`);
        thread.status = status;
      }
      return threadJson(c.ctx, c.repo, c.pr, thread);
    },

    /** PATCH .../comments/{id}: edit your own comment. */
    updateComment(c: WriteCall): unknown {
      const thread = threadIn(c);
      const comment = thread?.comments.find((x) => String(x.id) === c.params['commentId']);
      if (!thread || !comment) return notFound(c.reply, `The comment ${c.params['commentId']}`);
      if (comment.author !== d.login(c.req)) return d.fail(c.reply, 403, 'TF401027: You cannot edit a comment written by someone else.', 'GitPullRequestCommentAccessException');
      const content = text(bodyOf(c.req)['content']);
      if (content === undefined) return bad(c.reply, 'The comment needs content.');
      comment.content = content;
      return commentJson(c.ctx, c.repo, c.pr, thread, comment);
    },

    /** PUT .../reviewers/{id}: add the reviewer, or change their vote and flags. A vote is only ever your own. */
    putReviewer(c: WriteCall): unknown {
      const w = d.world();
      const id = c.params['reviewerId'] ?? '';
      const person = w.identityById(id);
      const team = person ? undefined : c.repo.project.teams.find((t) => t.id === id);
      if (!person && !team) return notFound(c.reply, `The identity ${id}`);
      const b = bodyOf(c.req);
      const me = w.identities.get(d.login(c.req));
      if (b['vote'] !== undefined) {
        if (typeof b['vote'] !== 'number' || !VOTES.includes(b['vote'])) return bad(c.reply, `The vote "${String(b['vote'])}" is not valid. Use 10, 5, 0, -5 or -10.`);
        if (person?.id !== me?.id) return d.fail(c.reply, 403, 'TF401177: You can only vote for yourself.', 'GitPullRequestReviewerAccessException');
      }
      let r: WorldReviewer | undefined = c.pr.reviewers.find((x) => x.id === id);
      if (!r) {
        r = { identity: person?.key ?? team?.name ?? '', id, isContainer: person === undefined, vote: 0, isRequired: false, hasDeclined: false, isFlagged: false };
        c.pr.reviewers.push(r);
        // Voting on a PR you are not on makes you its reviewer and says only that you voted.
        if (b['vote'] === undefined) leaveSystemThread(c, `${nameOf(me?.id ?? '', d.login(c.req))} added ${person?.displayName ?? team?.name ?? id} as a reviewer`, { CodeReviewThreadType: 'ReviewersUpdate', CodeReviewReviewersUpdatedNumAdded: '1' });
      }
      if (b['vote'] !== undefined && b['vote'] !== r.vote) {
        const word = b['vote'] === 0 ? 'reset their vote' : `voted ${String(b['vote'])}`;
        leaveSystemThread(c, `${person?.displayName ?? id} ${word}`, { CodeReviewThreadType: 'VoteUpdate', CodeReviewVoteResult: String(b['vote']) });
      }
      if (b['vote'] !== undefined) r.vote = b['vote'] as Vote;
      if (typeof b['isRequired'] === 'boolean') r.isRequired = b['isRequired'];
      if (typeof b['hasDeclined'] === 'boolean') r.hasDeclined = b['hasDeclined'];
      if (typeof b['isFlagged'] === 'boolean') r.isFlagged = b['isFlagged'];
      return reviewerJson(c.ctx, c.repo.project, c.pr, r, c.repo);
    },

    /** POST .../reviewers: add several, each `{ id, isRequired? }`. */
    addReviewers(c: WriteCall): unknown {
      const w = d.world();
      const list = Array.isArray(c.req.body) ? (c.req.body as Body[]) : [];
      if (list.length === 0) return bad(c.reply, 'Send a list of reviewers, each with an id.');
      const added: WorldReviewer[] = [];
      for (const item of list) {
        const id = text(item['id']) ?? '';
        const person = w.identityById(id);
        const team = person ? undefined : c.repo.project.teams.find((t) => t.id === id);
        if (!person && !team) return notFound(c.reply, `The identity ${id}`);
        let r = c.pr.reviewers.find((x) => x.id === id);
        if (!r) {
          r = { identity: person?.key ?? team?.name ?? '', id, isContainer: person === undefined, vote: 0, isRequired: false, hasDeclined: false, isFlagged: false };
          c.pr.reviewers.push(r);
          leaveSystemThread(c, `${nameOf(w.identities.get(d.login(c.req))?.id ?? '', d.login(c.req))} added ${person?.displayName ?? team?.name ?? id} as a reviewer`, { CodeReviewThreadType: 'ReviewersUpdate', CodeReviewReviewersUpdatedNumAdded: '1' });
        }
        if (typeof item['isRequired'] === 'boolean') r.isRequired = item['isRequired'];
        added.push(r);
      }
      return { count: added.length, value: added.map((r) => reviewerJson(c.ctx, c.repo.project, c.pr, r, c.repo)) };
    },

    /** DELETE .../reviewers/{id}. */
    deleteReviewer(c: WriteCall): unknown {
      const i = c.pr.reviewers.findIndex((x) => x.id === c.params['reviewerId']);
      if (i === -1) return notFound(c.reply, `The reviewer ${c.params['reviewerId']}`);
      c.pr.reviewers.splice(i, 1);
      return c.reply.code(204).send();
    },

    /** PATCH .../pullRequests/{id}: complete, abandon, reactivate, retitle, draft or publish. */
    updatePr(c: WriteCall): unknown {
      const b = bodyOf(c.req);
      const pr = c.pr;
      const now = d.now();
      const status = b['status'];
      if (status !== undefined && status !== 'active' && status !== 'abandoned' && status !== 'completed') return bad(c.reply, `The pull request status "${String(status)}" is not valid.`);
      if (pr.status !== 'active' && (status === 'completed' || status === 'abandoned') && status !== pr.status) {
        return bad(c.reply, `TF401179: The pull request is ${pr.status} and cannot be changed to ${status}.`, 'GitPullRequestStatusConflictException');
      }
      if (pr.status === 'completed' && status === 'active') return bad(c.reply, 'TF401179: A completed pull request cannot be reactivated.', 'GitPullRequestStatusConflictException');
      if (pr.status === 'completed' && (b['title'] !== undefined || b['description'] !== undefined || b['isDraft'] !== undefined)) return bad(c.reply, 'TF401179: A completed pull request cannot be edited.', 'GitPullRequestStatusConflictException');

      if (text(b['title']) !== undefined) pr.title = b['title'] as string;
      if (typeof b['description'] === 'string') pr.description = b['description'];
      if (typeof b['isDraft'] === 'boolean') pr.isDraft = b['isDraft'];

      if (status === 'abandoned' && pr.status === 'active') {
        pr.status = 'abandoned';
        pr.closedDate = now;
        pr.closedBy = d.login(c.req);
      } else if (status === 'active' && pr.status === 'abandoned') {
        pr.status = 'active';
        pr.closedDate = null;
        pr.closedBy = null;
      } else if (status === 'completed' && pr.status === 'active') {
        const failed = complete(c, b, now);
        if (failed) return failed;
      }
      return prJson(c.ctx, c.repo, pr);
    },
  };

  /** Completes a PR: draft, stale source and policies are checked, then the branches are merged in the repo. */
  function complete(c: WriteCall, b: Body, now: string): FastifyReply | undefined {
    const pr = c.pr;
    if (pr.isDraft) return bad(c.reply, 'TF401177: A draft pull request cannot be completed. Publish it first.', 'GitPullRequestStatusConflictException');
    const last = pr.iterations.at(-1);
    const given = (b['lastMergeSourceCommit'] as Body | undefined)?.['commitId'];
    if (typeof given !== 'string') return bad(c.reply, 'TF401240: lastMergeSourceCommit is required to complete a pull request.');
    if (given !== last?.sourceCommit) return bad(c.reply, 'TF401178: The source branch has changed since the pull request was last read. Refresh and try again.', 'GitPullRequestStaleException');

    const blocking = applicablePolicies(c.repo.project, c.repo, pr).filter((p) => p.isBlocking && !['approved', 'notApplicable'].includes(evaluate(pr, p).status));
    if (blocking.length > 0) {
      const names = blocking.map((p) => POLICY_TYPES[p.type].displayName).join(', ');
      return bad(c.reply, `TF401180: The pull request cannot be completed until these policies pass: ${names}.`, 'GitPullRequestPolicyException');
    }
    const options = (b['completionOptions'] as Body | undefined) ?? {};
    const method = MERGE_METHOD[String(options['mergeStrategy'] ?? 'noFastForward')] ?? 'merge';
    const message = text(options['mergeCommitMessage']) ?? `Merged PR ${pr.id}: ${pr.title}`;
    const git = d.git();
    const key = `${c.repo.project.name}/${c.repo.name}`;
    if (pr.mergeStatus === 'conflicts') {
      pr.mergeFailure = { type: 'conflicts', message: 'The pull request has merge conflicts. Resolve them and try again.' };
      return undefined;
    }
    if (git?.has(key)) {
      const res = git.merge(key, { base: branchOf(pr.targetRefName), head: branchOf(pr.sourceRefName), message, method, at: new Date(Date.parse(now)) });
      if (!res.ok) {
        pr.mergeStatus = 'conflicts';
        pr.mergeFailure = { type: 'conflicts', message: 'The pull request has merge conflicts. Resolve them and try again.' };
        return undefined;
      }
      pr.mergeCommit = res.sha;
    }
    pr.mergeFailure = null;
    pr.mergeStatus = 'succeeded';
    pr.status = 'completed';
    pr.closedDate = now;
    pr.closedBy = d.login(c.req);
    return undefined;
  }
}

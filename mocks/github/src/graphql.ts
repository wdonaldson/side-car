import type { World, WorldPr, WorldRepo } from './world.js';

/**
 * The one GraphQL query shape the mock answers: a PR's review threads
 * (`repository { pullRequest { reviewThreads { nodes comments } } }`), paged with `first` and `after`.
 * Any other operation is a loud 501 naming it, so a connector that needs more fails a test
 * instead of silently getting nothing.
 */

export interface GraphqlResult { status: number; body: unknown }

const OPERATION = /\b(?:query|mutation|subscription)\s+([A-Za-z_]\w*)/;
const encode = (i: number): string => Buffer.from(`cursor:${i}`).toString('base64');
const decode = (c: unknown): number => {
  const m = typeof c === 'string' ? /^cursor:(\d+)$/.exec(Buffer.from(c, 'base64').toString('utf8')) : null;
  return m?.[1] === undefined ? -1 : Number(m[1]);
};

interface Thread { root: WorldPr['reviewComments'][number]; comments: WorldPr['reviewComments'] }

function threadsOf(pr: WorldPr): Thread[] {
  const byId = new Map(pr.reviewComments.map((c) => [c.id, c]));
  const rootOf = (c: WorldPr['reviewComments'][number]): number => {
    let cur = c;
    for (let next = byId.get(cur.replyTo ?? -1); next; next = byId.get(cur.replyTo ?? -1)) cur = next;
    return cur.id;
  };
  return pr.reviewComments
    .filter((c) => c.replyTo === undefined)
    .map((root) => ({ root, comments: pr.reviewComments.filter((c) => rootOf(c) === root.id) }));
}

/** Is this GraphQL request a mutation? Reads are POSTs too, so the write log needs to tell them apart. */
export const isMutation = (body: unknown): boolean => {
  const query = typeof body === 'object' && body !== null && 'query' in body ? (body as { query: unknown }).query : '';
  return typeof query === 'string' && /^\s*mutation\b/.test(query);
};

const MUTATION = /\b(resolveReviewThread|unresolveReviewThread)\b/;

/** `resolveReviewThread` and `unresolveReviewThread`: the thread id is `PRRT_<id of its first comment>`. */
function setResolved(world: World, query: string, v: Record<string, unknown>, login: string, resolved: boolean, now: string): GraphqlResult {
  const input = typeof v['input'] === 'object' && v['input'] !== null ? (v['input'] as Record<string, unknown>) : {};
  const given = v['threadId'] ?? input['threadId'] ?? /threadId:\s*"([^"]+)"/.exec(query)?.[1];
  const id = /^PRRT_(\d+)$/.exec(String(given))?.[1];
  const found = id === undefined ? undefined : world.repos.flatMap((r) => r.prs).map((pr) => ({ pr, root: pr.reviewComments.find((c) => c.id === Number(id) && c.replyTo === undefined) })).find((x) => x.root);
  if (!found?.root) {
    return { status: 200, body: { data: null, errors: [{ type: 'NOT_FOUND', path: [resolved ? 'resolveReviewThread' : 'unresolveReviewThread'], message: `Could not resolve to a node with the global id of '${String(given)}'.` }] } };
  }
  found.root.resolved = resolved;
  if (resolved) found.root.resolvedBy = login;
  else delete found.root.resolvedBy;
  found.pr.updatedAt = now;
  const field = resolved ? 'resolveReviewThread' : 'unresolveReviewThread';
  return { status: 200, body: { data: { [field]: { thread: { id: `PRRT_${found.root.id}`, isResolved: resolved } } } } };
}

/** `now` is the mock clock as `YYYY-MM-DDTHH:MM:SSZ`, for the time a write is stamped with. */
export function handleGraphql(world: World, body: unknown, login = '', now = world.now): GraphqlResult {
  const b = (typeof body === 'object' && body !== null ? body : {}) as { query?: unknown; variables?: Record<string, unknown> };
  const query = typeof b.query === 'string' ? b.query : '';
  const mutation = MUTATION.exec(query)?.[1];

  if (isMutation(b) && mutation !== undefined) return setResolved(world, query, b.variables ?? {}, login, mutation === 'resolveReviewThread', now);

  if (isMutation(b) || !/\breviewThreads\b/.test(query)) {
    const name = OPERATION.exec(query)?.[1] ?? 'anonymous';
    return {
      status: 501,
      body: {
        message: `Mock GitHub does not implement GraphQL operation "${name}"`,
        errors: [{ type: 'NOT_IMPLEMENTED', message: `Mock GitHub does not implement GraphQL operation "${name}". Only the review threads query and the resolveReviewThread and unresolveReviewThread mutations are served.` }],
      },
    };
  }

  const v = b.variables ?? {};
  const repo: WorldRepo | undefined = world.repo(String(v['owner'] ?? ''), String(v['name'] ?? ''));
  if (!repo) {
    return { status: 200, body: { data: { repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: `Could not resolve to a Repository with the name '${String(v['owner'])}/${String(v['name'])}'.` }] } };
  }
  const pr = repo.prs.find((p) => p.number === Number(v['number']));
  if (!pr) {
    return { status: 200, body: { data: { repository: { pullRequest: null } }, errors: [{ type: 'NOT_FOUND', path: ['repository', 'pullRequest'], message: `Could not resolve to a PullRequest with the number of ${String(v['number'])}.` }] } };
  }

  const all = threadsOf(pr);
  const first = Math.min(Math.max(Number(v['first'] ?? 30) || 30, 1), 100);
  const start = decode(v['after']) + 1;
  const page = all.slice(start, start + first);
  const nodes = page.map((t) => ({
    id: `PRRT_${t.root.id}`,
    isResolved: t.root.resolved,
    isOutdated: t.root.outdated,
    path: t.root.path,
    line: t.root.line,
    originalLine: t.root.line,
    diffSide: 'RIGHT',
    resolvedBy: t.root.resolved ? { login: t.root.resolvedBy ?? t.comments.at(-1)?.user ?? t.root.user } : null,
    comments: {
      totalCount: t.comments.length,
      nodes: t.comments.map((c) => ({
        id: `PRRC_${c.id}`,
        databaseId: c.id,
        author: { login: c.user, __typename: world.users.get(c.user)?.type ?? 'User' },
        body: c.body,
        createdAt: c.createdAt,
        path: c.path,
        line: c.line,
        replyTo: c.replyTo === undefined ? null : { databaseId: c.replyTo },
      })),
    },
  }));
  const end = start + page.length;
  return {
    status: 200,
    body: {
      data: {
        repository: {
          pullRequest: {
            reviewThreads: {
              totalCount: all.length,
              pageInfo: { hasNextPage: end < all.length, endCursor: encode(Math.max(end - 1, 0)) },
              nodes,
            },
          },
        },
      },
    },
  };
}

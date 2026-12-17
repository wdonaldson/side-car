/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import type { MockAdo } from '../src/index.js';
import { AUTH, JOBS, REPO, basic, start } from './helpers.js';

const PRIYA = { authorization: basic('mock-ado-pat-priya') };
const V = 'api-version=7.1';

const send = async (mock: MockAdo, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = AUTH) => {
  const res = await mock.app.inject({ method, url: `${url}${url.includes('?') ? '&' : '?'}${V}`, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: res.statusCode, json: <T = any>() => res.json() as T, headers: res.headers };
};
const idOf = (mock: MockAdo, key: string): string => mock.world.identities.get(key)?.id ?? '';
const pr = (n: number) => `${REPO}/pullrequests/${n}`;
const jobsPr = (n: number) => `${JOBS}/pullrequests/${n}`;

describe('threads and comments', () => {
  it('starts a general thread and a file thread, and a later read sees both', async () => {
    const { mock, get } = await start();
    const general = await send(mock, 'POST', `${pr(2002)}/threads`, { comments: [{ parentCommentId: 0, content: 'Can you add a test?', commentType: 1 }], status: 1 });
    expect(general.status).toBe(200);
    expect(general.json()).toMatchObject({ id: 1, status: 'active', threadContext: null, comments: [{ id: 1, parentCommentId: 0, content: 'Can you add a test?', author: { uniqueName: 'tomas.berg@contoso.example' } }] });
    const file = await send(mock, 'POST', `${pr(2002)}/threads`, {
      comments: [{ content: 'Rename this.' }], status: 'active',
      threadContext: { filePath: '/src/Billing/StatementExport.cs', rightFileStart: { line: 12, offset: 1 }, rightFileEnd: { line: 12, offset: 5 } },
    });
    expect(file.json()).toMatchObject({ id: 2, threadContext: { filePath: '/src/Billing/StatementExport.cs', rightFileStart: { line: 12 } } });
    const read = (await get(`${pr(2002)}/threads`)).json<any>();
    expect(read.value.map((t: any) => t.id)).toEqual([1, 2]);
  });

  it('replies in a thread and edits only your own comment', async () => {
    const { mock, get } = await start();
    const reply = await send(mock, 'POST', `${pr(2001)}/threads/501/comments`, { content: 'Fixed in the next push.', parentCommentId: 2 });
    expect(reply.status).toBe(200);
    expect(reply.json()).toMatchObject({ id: 3, parentCommentId: 2, content: 'Fixed in the next push.' });
    expect((await get(`${pr(2001)}/threads/501/comments`)).json<any>().count).toBe(3);
    const mine = await send(mock, 'PATCH', `${pr(2001)}/threads/501/comments/3`, { content: 'Fixed.' });
    expect(mine.json().content).toBe('Fixed.');
    const theirs = await send(mock, 'PATCH', `${pr(2001)}/threads/501/comments/1`, { content: 'Hijack' });
    expect(theirs.status).toBe(403);
    expect((await get(`${pr(2001)}/threads/501/comments/1`)).json<any>().content).not.toBe('Hijack');
  });

  it('resolves a thread by status, by name or number, and reopens it', async () => {
    const { mock, get } = await start();
    const fixed = await send(mock, 'PATCH', `${pr(2001)}/threads/501`, { status: 'fixed' });
    expect(fixed.json().status).toBe('fixed');
    expect((await get(`${pr(2001)}/threads/501`)).json<any>().status).toBe('fixed');
    expect((await send(mock, 'PATCH', `${pr(2001)}/threads/501`, { status: 1 })).json().status).toBe('active');
    expect((await send(mock, 'PATCH', `${pr(2001)}/threads/501`, { status: 4 })).json().status).toBe('closed');
  });

  it('resolving every open thread passes the comment-requirements policy on the next read', async () => {
    const { mock, get } = await start();
    const states = async () => {
      const p = mock.world.projects[0];
      const artifact = `vstfs:///CodeReview/CodeReviewId/${p?.id}/2001`;
      const rows = (await get(`/contoso/${encodeURIComponent(p?.name ?? '')}/_apis/policy/evaluations?artifactId=${encodeURIComponent(artifact)}`, { version: '7.1-preview' })).json<any>().value;
      return rows.find((r: any) => r.configuration.type.displayName === 'Comment requirements').status as string;
    };
    expect(await states()).toBe('rejected');
    const threads = (await get(`${pr(2001)}/threads`)).json<any>().value as { id: number; status: string }[];
    for (const t of threads.filter((x) => x.status === 'active' || x.status === 'pending')) await send(mock, 'PATCH', `${pr(2001)}/threads/${t.id}`, { status: 'fixed' });
    expect(await states()).toBe('approved');
  });

  it('rejects what the service would: no content, a bad status, a parent that is not there, an unknown thread or PR', async () => {
    const { mock } = await start();
    expect((await send(mock, 'POST', `${pr(2002)}/threads`, { comments: [] })).status).toBe(400);
    expect((await send(mock, 'POST', `${pr(2002)}/threads`, { comments: [{ content: 'x' }], status: 'resolved' })).status).toBe(400);
    expect((await send(mock, 'POST', `${pr(2002)}/threads`, { comments: [{ content: 'x' }], threadContext: { filePath: 'no-slash' } })).status).toBe(400);
    expect((await send(mock, 'POST', `${pr(2001)}/threads/501/comments`, { content: 'x', parentCommentId: 99 })).status).toBe(400);
    expect((await send(mock, 'POST', `${pr(2001)}/threads/999/comments`, { content: 'x' })).status).toBe(404);
    expect((await send(mock, 'PATCH', `${pr(2001)}/threads/501`, { status: 'resolved' })).status).toBe(400);
    expect((await send(mock, 'POST', `${pr(9999)}/threads`, { comments: [{ content: 'x' }] })).status).toBe(404);
  });
});

describe('reviewers and votes', () => {
  it('votes as yourself; the vote is on the PR and in the reviewer list on the next read', async () => {
    const { mock, get } = await start();
    const me = idOf(mock, 'priya-raman');
    const res = await send(mock, 'PUT', `${pr(2002)}/reviewers/${me}`, { vote: 10 }, PRIYA);
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({ vote: 10, id: me, uniqueName: 'priya.raman@contoso.example' });
    expect((await get(`${pr(2002)}/reviewers`)).json<any>().value).toMatchObject([{ id: me, vote: 10 }]);
    expect((await get(pr(2002))).json<any>().reviewers).toMatchObject([{ id: me, vote: 10 }]);
    await send(mock, 'PUT', `${pr(2002)}/reviewers/${me}`, { vote: -5 }, PRIYA);
    expect((await get(`${pr(2002)}/reviewers/${me}`)).json<any>().vote).toBe(-5);
    await send(mock, 'PUT', `${pr(2002)}/reviewers/${me}`, { vote: 0 }, PRIYA);
    expect((await get(`${pr(2002)}/reviewers/${me}`)).json<any>().vote).toBe(0);
  });

  it('will not vote for someone else, or with a vote the service does not have', async () => {
    const { mock, get } = await start();
    const jun = idOf(mock, 'jun-takeda');
    expect((await send(mock, 'PUT', `${pr(2002)}/reviewers/${jun}`, { vote: 10 }, PRIYA)).status).toBe(403);
    expect((await send(mock, 'PUT', `${pr(2002)}/reviewers/${idOf(mock, 'priya-raman')}`, { vote: 7 }, PRIYA)).status).toBe(400);
    expect((await get(`${pr(2002)}/reviewers`)).json<any>().count).toBe(0);
  });

  it('adds a reviewer or a team, marks them required, and removes them', async () => {
    const { mock, get } = await start();
    const jun = idOf(mock, 'jun-takeda');
    const put = await send(mock, 'PUT', `${pr(2002)}/reviewers/${jun}`, { isRequired: true });
    expect(put.json()).toMatchObject({ isRequired: true, vote: 0, isContainer: false });
    const team = mock.world.projects[0]?.teams[0]?.id ?? '';
    const post = await send(mock, 'POST', `${pr(2002)}/reviewers`, [{ id: team, isRequired: false }]);
    expect(post.json().value[0]).toMatchObject({ id: team, isContainer: true });
    expect((await get(`${pr(2002)}/reviewers`)).json<any>().count).toBe(2);
    expect((await send(mock, 'DELETE', `${pr(2002)}/reviewers/${jun}`)).status).toBe(204);
    expect((await get(`${pr(2002)}/reviewers`)).json<any>().count).toBe(1);
    expect((await send(mock, 'DELETE', `${pr(2002)}/reviewers/${jun}`)).status).toBe(404);
    expect((await send(mock, 'PUT', `${pr(2002)}/reviewers/${'0'.repeat(8)}-0000-0000-0000-000000000000`, { isRequired: true })).status).toBe(404);
    expect((await send(mock, 'POST', `${pr(2002)}/reviewers`, [])).status).toBe(400);
  });

  it('votes move the minimum-reviewers policy: it needs two approvals and passes on the second', async () => {
    const { mock, get } = await start();
    const p = mock.world.projects[0];
    const artifact = `vstfs:///CodeReview/CodeReviewId/${p?.id}/2003`;
    const minimum = async () => {
      const rows = (await get(`/contoso/${encodeURIComponent(p?.name ?? '')}/_apis/policy/evaluations?artifactId=${encodeURIComponent(artifact)}`, { version: '7.1-preview' })).json<any>().value;
      return rows.find((r: any) => r.configuration.type.displayName === 'Minimum number of reviewers').status as string;
    };
    expect(await minimum()).toBe('running');
    await send(mock, 'PUT', `${pr(2003)}/reviewers/${idOf(mock, 'priya-raman')}`, { vote: 10 }, PRIYA);
    expect(await minimum()).toBe('running');
    await send(mock, 'PUT', `${pr(2003)}/reviewers/${idOf(mock, 'tomas-berg')}`, { vote: 5 });
    expect(await minimum()).toBe('approved');
    await send(mock, 'PUT', `${pr(2003)}/reviewers/${idOf(mock, 'priya-raman')}`, { vote: -10 }, PRIYA);
    expect(await minimum()).toBe('rejected');
  });
});

describe('what the service leaves on a PR when a reviewer is added or votes', () => {
  const systemThreads = async (get: (url: string) => Promise<{ json<T = any>(): T }>, id: number) =>
    (await get(`${pr(id)}/threads`)).json<any>().value.filter((t: any) => t.comments[0].commentType === 'system') as any[];

  it('leaves a closed system thread for a vote, with the thread type and the vote, so a client sees when it was cast', async () => {
    const { mock, get } = await start();
    const me = idOf(mock, 'priya-raman');
    await send(mock, 'PUT', `${pr(2002)}/reviewers/${me}`, { vote: 10 }, PRIYA);
    const [thread, ...rest] = await systemThreads(get, 2002);
    expect(rest).toEqual([]);
    expect(thread).toMatchObject({
      status: 'closed',
      properties: { CodeReviewThreadType: { $value: 'VoteUpdate' }, CodeReviewVoteResult: { $value: '10' } },
      comments: [{ commentType: 'system', author: { id: me }, publishedDate: expect.any(String) }],
    });
    // The same vote again changes nothing, so it says nothing; a new vote says it.
    await send(mock, 'PUT', `${pr(2002)}/reviewers/${me}`, { vote: 10 }, PRIYA);
    expect(await systemThreads(get, 2002)).toHaveLength(1);
    await send(mock, 'PUT', `${pr(2002)}/reviewers/${me}`, { vote: -5 }, PRIYA);
    expect((await systemThreads(get, 2002)).map((t) => t.properties.CodeReviewVoteResult.$value)).toEqual(['10', '-5']);
  });

  it('leaves one for a reviewer added, by either route, and none for one already there', async () => {
    const { mock, get } = await start();
    const jun = idOf(mock, 'jun-takeda');
    const mina = idOf(mock, 'mina-okafor');
    await send(mock, 'PUT', `${pr(2002)}/reviewers/${jun}`, { isRequired: true });
    await send(mock, 'POST', `${pr(2002)}/reviewers`, [{ id: mina }]);
    await send(mock, 'POST', `${pr(2002)}/reviewers`, [{ id: mina, isRequired: true }]);
    const threads = await systemThreads(get, 2002);
    expect(threads.map((t) => t.properties.CodeReviewThreadType.$value)).toEqual(['ReviewersUpdate', 'ReviewersUpdate']);
    expect(threads.every((t) => t.status === 'closed')).toBe(true);
  });

  it('is a write the thread list shows to the next read of when the PR last changed', async () => {
    const { mock, get } = await start();
    const before = (await get(`${pr(2002)}/threads`)).json<any>().count as number;
    await send(mock, 'PUT', `${pr(2002)}/reviewers/${idOf(mock, 'priya-raman')}`, { vote: 5 }, PRIYA);
    expect((await get(`${pr(2002)}/threads`)).json<any>().count).toBe(before + 1);
  });
});

describe('completing, abandoning and reactivating', () => {
  const head = async (get: (url: string) => Promise<any>, url: string) => (await get(url)).json().lastMergeSourceCommit.commitId as string;

  it('completes a PR that passes its policies: completed on the next read, with who and when', async () => {
    const { mock, get } = await start();
    const commitId = await head(get, jobsPr(2010));
    const res = await send(mock, 'PATCH', jobsPr(2010), { status: 'completed', lastMergeSourceCommit: { commitId }, completionOptions: { mergeStrategy: 'squash', deleteSourceBranch: true } });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({ status: 'completed', closedDate: '2026-03-02T10:00:00Z', closedBy: { uniqueName: 'tomas.berg@contoso.example' }, mergeStatus: 'succeeded' });
    expect((await get(jobsPr(2010))).json<any>().status).toBe('completed');
    expect((await get(`${JOBS}/pullrequests?searchCriteria.status=active`)).json<any>().value.map((p: any) => p.pullRequestId)).not.toContain(2010);
    expect((await send(mock, 'PATCH', jobsPr(2010), { status: 'abandoned' })).status).toBe(400);
    expect((await send(mock, 'PATCH', jobsPr(2010), { status: 'active' })).status).toBe(400);
  });

  it('refuses to complete without the head commit, with a stale one, as a draft, or while a blocking policy has not passed', async () => {
    const { mock, get } = await start();
    expect((await send(mock, 'PATCH', jobsPr(2010), { status: 'completed' })).status).toBe(400);
    expect((await send(mock, 'PATCH', jobsPr(2010), { status: 'completed', lastMergeSourceCommit: { commitId: '0'.repeat(40) } })).json().message).toMatch(/TF401178/);
    expect((await send(mock, 'PATCH', `${pr(2002)}`, { status: 'completed', lastMergeSourceCommit: { commitId: await head(get, pr(2002)) } })).json().message).toMatch(/draft/);
    const blocked = await send(mock, 'PATCH', pr(2003), { status: 'completed', lastMergeSourceCommit: { commitId: await head(get, pr(2003)) } });
    expect(blocked.status).toBe(400);
    expect(blocked.json().message).toMatch(/Minimum number of reviewers/);
    expect((await get(pr(2003))).json<any>().status).toBe('active');
  });

  it('a conflicting PR stays active and says why', async () => {
    const { mock, get } = await start();
    mock.world.projects[0]?.policies.forEach((p) => { p.isBlocking = false; });
    const res = await send(mock, 'PATCH', pr(2001), { status: 'completed', lastMergeSourceCommit: { commitId: await head(get, pr(2001)) } });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({ status: 'active', mergeFailureType: 'conflicts' });
    expect((await get(pr(2001))).json<any>()).toMatchObject({ status: 'active', mergeFailureType: 'conflicts' });
  });

  it('abandons and reactivates, and edits title, description and draft state', async () => {
    const { mock, get } = await start();
    const gone = await send(mock, 'PATCH', pr(2002), { status: 'abandoned' });
    expect(gone.json()).toMatchObject({ status: 'abandoned', closedDate: '2026-03-02T10:00:00Z' });
    expect((await get(`${REPO}/pullrequests?searchCriteria.status=abandoned`)).json<any>().value.map((p: any) => p.pullRequestId)).toContain(2002);
    const back = await send(mock, 'PATCH', pr(2002), { status: 'active', isDraft: false, title: 'Statement export', description: 'Ready.' });
    expect(back.json()).toMatchObject({ status: 'active', isDraft: false, title: 'Statement export', description: 'Ready.' });
    expect(back.json().closedDate).toBeUndefined();
    expect((await send(mock, 'PATCH', pr(2002), { status: 'merged' })).status).toBe(400);
  });

  it('also answers on the project-wide pull request URL', async () => {
    const { mock, get } = await start();
    const res = await send(mock, 'PATCH', '/contoso/Billing%20Platform/_apis/git/pullrequests/2002', { status: 'abandoned' });
    expect(res.status).toBe(200);
    expect((await get(pr(2002))).json<any>().status).toBe('abandoned');
  });
});

describe('writes obey the same rules as reads', () => {
  it('need a valid PAT and an api-version', async () => {
    const { mock } = await start();
    expect((await send(mock, 'POST', `${pr(2002)}/threads`, { comments: [{ content: 'x' }] }, { authorization: basic('nope') })).status).toBe(401);
    const noVersion = await mock.app.inject({ method: 'POST', url: `${pr(2002)}/threads`, headers: AUTH, payload: { comments: [{ content: 'x' }] } });
    expect(noVersion.statusCode).toBe(400);
    expect(mock.writeLog.list().map((w) => w.status)).toEqual([401, 400]);
    expect(mock.world.projects[0]?.repos[0]?.prs.find((p) => p.id === 2002)?.threads).toEqual([]);
  });

  it('meet faults: a throttle or a 5xx changes nothing and the attempt is logged', async () => {
    const { mock, get } = await start();
    mock.faults.add({ kind: 'throttle', times: 1 });
    expect((await send(mock, 'POST', `${pr(2002)}/threads`, { comments: [{ content: 'a' }] })).status).toBe(429);
    const res = await mock.app.inject({ method: 'POST', url: `${pr(2002)}/threads?${V}`, headers: { ...AUTH, 'x-mock-fault': 'server-error:503' }, payload: { comments: [{ content: 'b' }] } });
    expect(res.statusCode).toBe(503);
    expect((await get(`${pr(2002)}/threads`)).json<any>().count).toBe(0);
    expect(mock.writeLog.list().map((w) => w.status)).toEqual([429, 503]);
    expect(mock.writeLog.applied()).toEqual([]);
  });

  it('are logged with who sent them, and reads are not', async () => {
    const { mock, get } = await start();
    await get(`${pr(2001)}/threads`);
    expect(mock.writeLog.list()).toEqual([]);
    await send(mock, 'POST', `${pr(2002)}/threads`, { comments: [{ content: 'hello' }] });
    const [w] = mock.writeLog.list();
    expect(w).toMatchObject({ seq: 1, method: 'POST', status: 200, login: 'tomas-berg', at: '2026-03-02T10:00:00.000Z', body: { comments: [{ content: 'hello' }] } });
    expect(w?.url).toContain('/threads');
    const res = await mock.app.inject({ method: 'GET', url: '/__mock/writes' });
    expect(res.json()).toMatchObject({ count: 1, applied: 1 });
    expect((await mock.app.inject({ method: 'DELETE', url: '/__mock/writes' })).statusCode).toBe(204);
    expect(mock.writeLog.list()).toEqual([]);
  });

  it('accept a json-patch content type', async () => {
    const { mock } = await start();
    const res = await mock.app.inject({ method: 'PATCH', url: `${pr(2002)}?${V}`, headers: { ...AUTH, 'content-type': 'application/json-patch+json' }, payload: JSON.stringify({ title: 'Patched' }) });
    expect(res.statusCode).toBe(200);
    expect(res.json().title).toBe('Patched');
    const bad = await mock.app.inject({ method: 'PATCH', url: `${pr(2002)}?${V}`, headers: { ...AUTH, 'content-type': 'application/json-patch+json' }, payload: '{nope' });
    expect(bad.statusCode).toBe(400);
  });
});

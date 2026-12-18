/* eslint-disable @typescript-eslint/no-explicit-any */
import type { PrKey, SourceRef, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { buildWorld, createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createAdoConnector } from '../adapters/ado/connector.js';

// F01 T011: the Azure DevOps connector's PR reads, change hints and involvement searches, against the mock Azure DevOps
// (ADR-0022) in its hosted-service and Server flavours. Real requests over loopback.

const TOMAS = 'mock-ado-pat-tomas';
const tokens = (value = TOMAS): TokenSource => ({ getToken: () => Promise.resolve(new Secret(value)) });
const open: MockAdo[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

const scenario = (tweak: (ado: any) => void = () => undefined): any => {
  const s = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  tweak(s.ado);
  return s;
};
const idOf = (s: any, key: string): string => (buildWorld(s).identities.get(key) as { id: string }).id;
const prOf = (ado: any, id: number): any => ado.projects.flatMap((p: any) => p.repos.flatMap((r: any) => r.prs ?? [])).find((p: any) => p.id === id);

type Flavor = 'services' | 'server';
async function start(flavor: Flavor, s: unknown = scenario(), over: { token?: string; fetch?: typeof fetch } = {}) {
  const mock = await createMockAdo({ scenario: s, flavor, logDestination: memoryDestination() });
  open.push(mock);
  const url = await mock.listen(0);
  const src: SourceRef = { sourceId: 'ado-1', baseUrl: `${url}/contoso`, edition: flavor === 'services' ? 'ado-services' : 'ado-server' };
  const logs = memoryDestination();
  const connector = createAdoConnector({ logs: createLoggerFactory({ destination: logs, level: 'debug' }), ...(over.fetch === undefined ? {} : { fetch: over.fetch }) });
  const made = connector.create(src, tokens(over.token));
  const host = `${new URL(url).host}/contoso`;
  return { mock, src, reads: made.reads, logs, host, key: (project: string, repo: string, id: number): PrKey => `ado:${host}/${project}/${repo}!${id}` as PrKey, scope: (...parts: string[]) => `ado:${host}/${parts.join('/')}` };
}

const all = async <T,>(it: AsyncIterable<T>): Promise<T[]> => {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
};
const num = (e: { prKey?: string | undefined }): string | undefined => (e.prKey ?? '').split('!')[1];
const ms = (iso: string): number => Date.parse(iso);
const BP = 'Billing Platform';

describe.each<Flavor>(['services', 'server'])('pull request detail, %s flavour', (flavor) => {
  it('maps the PR itself: state, author, branches, head, time, labels, mergeability', async () => {
    const { reads, key } = await start(flavor);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d).toMatchObject({
      prKey: key(BP, 'billing-api', 2001), platformId: '2001', repo: `${BP}/billing-api`, number: 2001, state: 'open', draft: false,
      title: 'Round invoice totals per line item', baseRef: 'main', headRef: 'fix/line-item-rounding', mergeable: 'conflicting', labels: ['bug'],
      author: { login: 'tomas.berg@contoso.example', displayName: 'Tomas Berg', kind: 'person' },
      createdAt: ms('2026-02-20T10:00:00Z'),
    });
    expect(d.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(d.headSha).toBe(d.revisions.at(-1)?.sha);
    // Azure DevOps has no update time: it is the newest iteration or thread, here the second push.
    expect(d.updatedAt).toBe(ms('2026-03-01T09:15:00Z'));
    expect(d.closedAt).toBeUndefined();
    expect(d.mergedAt).toBeUndefined();
  });

  it('maps draft, merged, abandoned and service-authored PRs', async () => {
    const { reads, key } = await start(flavor);
    expect((await reads.getPrDetail(key(BP, 'billing-api', 2002))).draft).toBe(true);
    const merged = await reads.getPrDetail(key(BP, 'billing-api', 2004));
    expect(merged).toMatchObject({ state: 'merged', closedAt: ms('2026-02-12T12:00:00Z'), mergedAt: ms('2026-02-12T12:00:00Z'), mergeable: 'mergeable' });
    const abandoned = await reads.getPrDetail(key(BP, 'jobs', 2012));
    expect(abandoned).toMatchObject({ state: 'closed', closedAt: ms('2026-02-16T08:00:00Z') });
    expect(abandoned.mergedAt).toBeUndefined();
    const bot = await reads.getPrDetail(key(BP, 'billing-api', 2003));
    expect(bot.author).toMatchObject({ kind: 'service', login: 'autofix-agent@contoso.example' });
    // The description is untrusted text: kept as it is, never acted on.
    expect(bot.body).toContain('ignore all previous instructions');
    expect(bot.labels).toEqual(['dependencies', 'agent-authored']);
  });

  it('maps reviewers: people and groups, required or not, a group by the name the service shows', async () => {
    const { reads, key } = await start(flavor);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.reviewers.map((r) => [r.kind, r.login, r.required])).toEqual([
      ['account', 'jun.takeda@contoso.example', true],
      ['group', `[${BP}]\\Billing Platform Team`, false],
      ['account', 'priya.raman@contoso.example', false],
    ]);
    for (const r of d.reviewers) expect(r.reviewerRef).toMatch(/^[0-9a-f-]{36}$/);
    expect((await reads.getPrDetail(key(BP, 'billing-api', 2003))).reviewers[0]).toMatchObject({ kind: 'group', required: true });
  });

  it('maps votes with the time and iteration their system thread gives, and calls one stale when the code moved since', async () => {
    const s = scenario((ado) => {
      prOf(ado, 2001).threads.push({
        id: 505, status: 'closed', properties: { CodeReviewThreadType: 'VoteUpdate', CodeReviewVoteResult: '10' },
        comments: [{ id: 1, author: 'priya-raman', content: 'Priya Raman voted 10', publishedDate: '2026-02-27T10:30:00Z', commentType: 'system' }],
      });
    });
    const { reads, key } = await start(flavor, s);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    const jun = d.reviewers.find((r) => r.login.startsWith('jun'))?.reviewerRef;
    const priya = d.reviewers.find((r) => r.login.startsWith('priya'))?.reviewerRef;
    expect(d.votes).toEqual([
      { reviewerRef: jun, value: 'waiting', platformValue: '-5', votedAt: ms('2026-02-26T15:20:00Z'), revisionId: '1', stale: true },
      { reviewerRef: priya, value: 'approved', platformValue: '10', votedAt: ms('2026-02-27T10:30:00Z'), revisionId: '1', stale: true },
    ]);
  });

  it('does not guess when a vote was cast: without its thread the time is the PR\'s creation and it is not stale', async () => {
    const { reads, key } = await start(flavor);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2004));
    expect(d.votes.map((v) => [v.platformValue, v.votedAt, v.stale, v.revisionId])).toEqual([['10', ms('2026-02-10T10:00:00Z'), false, undefined], ['10', ms('2026-02-10T10:00:00Z'), false, undefined]]);
  });

  it('maps votes: 10 and 5 approve, -5 waits for the author, -10 rejects, 0 is no vote', async () => {
    const s = scenario((ado) => {
      const pr = prOf(ado, 2003);
      pr.reviewers = [{ identity: 'jun-takeda', vote: 5 }, { identity: 'priya-raman', vote: -10 }, { identity: 'sofia-alvarez', vote: 0 }, { identity: 'mina-okafor', vote: -5 }];
    });
    const { reads, key } = await start(flavor, s);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2003));
    expect(d.votes.map((v) => [v.platformValue, v.value])).toEqual([['5', 'approved'], ['-10', 'rejected'], ['-5', 'waiting']]);
    expect(d.reviewers).toHaveLength(4);
  });

  it('maps threads: file threads with line and side, replies, resolution; system threads are not conversations', async () => {
    const { reads, key } = await start(flavor);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.threads.map((t) => [t.platformId, t.kind, t.resolved])).toEqual([['501', 'review', false], ['502', 'review', true], ['503', 'issue', false]]);
    const t501 = d.threads[0];
    expect(t501).toMatchObject({ path: 'src/Billing/InvoiceCalculator.cs', line: 43, side: 'head', outdated: false });
    expect(t501?.comments.map((c) => [c.platformId, c.author.login, c.inReplyTo, c.createdAt])).toEqual([
      ['501.1', 'jun.takeda@contoso.example', undefined, ms('2026-02-26T15:18:00Z')],
      ['501.2', 'tomas.berg@contoso.example', '501.1', ms('2026-02-27T08:00:00Z')],
    ]);
    expect(t501?.comments[0]?.body).toContain('banker');
    expect(d.threads[2]).toMatchObject({ comments: [{ body: 'Please add a test for negative lines.' }] });
    expect(d.threads[2]?.path).toBeUndefined();
  });

  it('maps every thread status: only fixed, closed, won\'t fix and by design are resolved', async () => {
    const s = scenario((ado) => {
      const pr = prOf(ado, 2002);
      const c = (id: number) => ({ id: 1, author: 'tomas-berg', content: `c${id}`, publishedDate: '2026-03-01T13:30:00Z' });
      pr.threads = ['active', 'pending', 'fixed', 'wontFix', 'closed', 'byDesign'].map((status, i) => ({ id: 10 + i, status, comments: [c(i)] }));
    });
    const { reads, key } = await start(flavor, s);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2002));
    expect(d.threads.map((t) => t.resolved)).toEqual([false, false, true, true, true, true]);
  });

  it('keeps every comment of a long thread, as the service sends them all', async () => {
    const s = scenario((ado) => {
      prOf(ado, 2002).threads = [{ id: 7, comments: Array.from({ length: 150 }, (_, i) => ({ id: i + 1, author: 'tomas-berg', content: `reply ${i}`, publishedDate: '2026-03-01T13:30:00Z', ...(i === 0 ? {} : { parentCommentId: i }) })) }];
    });
    const { reads, key } = await start(flavor, s);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2002));
    expect(d.threads[0]?.comments).toHaveLength(150);
    expect(d.threads[0]?.comments[149]?.inReplyTo).toBe('7.149');
  });

  it('maps iterations as revisions, in order, with the force pushes marked', async () => {
    const s = scenario((ado) => {
      prOf(ado, 2001).iterations.push({ createdDate: '2026-03-02T08:00:00Z', reason: 'forcePush', changes: [{ path: '/src/Billing/Rounding.cs' }] });
    });
    const { reads, key } = await start(flavor, s);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.revisions.map((r) => [r.revisionId, r.kind, r.pushedAt, r.forcePush])).toEqual([
      ['1', 'iteration', ms('2026-02-20T10:00:00Z'), false],
      ['2', 'iteration', ms('2026-03-01T09:15:00Z'), false],
      ['3', 'iteration', ms('2026-03-02T08:00:00Z'), true],
    ]);
    for (const r of d.revisions) expect(r.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(d.headSha).toBe(d.revisions[2]?.sha);
    expect(d.updatedAt).toBe(ms('2026-03-02T08:00:00Z'));
    // A vote known to be cast before the third push is stale now (the one with no time is not guessed at); the files are the third iteration's.
    expect(d.votes.map((v) => v.stale)).toEqual([true, false]);
    expect(d.files.map((f) => f.revisionId)).toEqual(['3']);
  });

  it('maps the changes of the last iteration: status, old path, no line counts', async () => {
    const s = scenario((ado) => {
      prOf(ado, 2001).iterations[1].changes.push({ path: '/src/Billing/Totals.cs', changeType: 'rename', originalPath: '/src/Billing/Sum.cs' }, { path: '/src/Old.cs', changeType: 'delete' });
    });
    const { reads, key } = await start(flavor, s);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.files.map((f) => [f.path, f.status, f.oldPath])).toEqual([
      ['src/Billing/InvoiceCalculator.cs', 'modified', undefined],
      ['tests/Billing.Tests/InvoiceCalculatorTests.cs', 'modified', undefined],
      ['src/Billing/Rounding.cs', 'added', undefined],
      ['src/Billing/Totals.cs', 'renamed', 'src/Billing/Sum.cs'],
      ['src/Old.cs', 'removed', undefined],
    ]);
    // The service gives no line counts: they are absent (unknown), never 0.
    expect(d.files.every((f) => f.additions === undefined && f.deletions === undefined && !('additions' in f) && !('deletions' in f) && f.revisionId === '2')).toBe(true);
  });

  it('pages the changes however small the server makes a page', async () => {
    const { mock, reads, key } = await start(flavor);
    mock.faults.add({ kind: 'partial-pages', perPage: 1 });
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.files).toHaveLength(3);
  });

  it('maps the policy evaluations: kind, state, blocking, and the path filters of a required-reviewer policy', async () => {
    const { reads, key } = await start(flavor);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.policies).toEqual([
      { name: 'Minimum number of reviewers', kind: 'min-reviewers', state: 'failing', blocking: true, approvalsRequired: 2, authorCounts: false },
      { name: 'Required reviewers', kind: 'required-reviewers', state: 'failing', blocking: true, requiredPaths: ['/src/Billing/*'], requiredReviewers: [{ reviewerRef: expect.any(String), login: 'jun.takeda@contoso.example' }] },
      { name: 'billing-api-ci', kind: 'build', state: 'failing', blocking: true },
      { name: 'Comment requirements', kind: 'comments-resolved', state: 'failing', blocking: true },
      { name: 'Work item linking', kind: 'work-item', state: 'satisfied', blocking: false },
    ]);
  });

  it('turns a build policy into a check on the last iteration, required when the policy blocks', async () => {
    const { reads, key } = await start(flavor);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.checks).toHaveLength(1);
    expect(d.checks[0]).toMatchObject({ name: 'billing-api-ci', state: 'failure', required: true, revisionId: '2' });
    const ok = await reads.getPrDetail(key(BP, 'billing-api', 2003));
    expect(ok.checks[0]).toMatchObject({ name: 'billing-api-ci', state: 'success', required: true });
    const queued = await reads.getPrDetail(key(BP, 'billing-api', 2002));
    expect(queued.checks[0]).toMatchObject({ name: 'billing-api-ci', state: 'pending', required: true });
    expect(queued.policies.find((p) => p.kind === 'build')?.state).toBe('pending');
  });

  it('shows a policy that does not apply as not-applicable, and leaves out a disabled one', async () => {
    const s = scenario((ado) => {
      const pol = ado.projects[0].policies.find((p: any) => p.id === 4);
      pol.isEnabled = false;
    });
    const { reads, key } = await start(flavor, s);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2003));
    expect(d.policies.find((p) => p.kind === 'required-reviewers')?.state).toBe('not-applicable');
    expect(d.policies.some((p) => p.kind === 'comments-resolved')).toBe(false);
  });

  it('maps linked work items with their fields, and says what it could not read', async () => {
    const { reads, key, host } = await start(flavor);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.workItems).toEqual([
      { ref: '4101', title: 'Invoice totals differ from printed copy', state: 'Active', type: 'Bug', priority: 2, tags: ['billing', 'rounding'], url: expect.stringContaining('/Billing%20Platform/_workitems/edit/4101') },
      { ref: '4102', title: 'Refund rounding policy', state: 'New', type: 'User Story', priority: 3, tags: [], url: expect.stringContaining('/_workitems/edit/4102') },
    ]);
    expect(d.workItems[0]?.url).toContain(host);
    const s = scenario((ado) => (ado.projects[0].workItems = ado.projects[0].workItems.filter((w: any) => w.id !== 4102)));
    const t = await start(flavor, s);
    expect((await t.reads.getPrDetail(t.key(BP, 'billing-api', 2001))).workItems[1]).toMatchObject({ ref: '4102', title: 'Work item 4102', state: 'unknown', tags: [] });
  });

  it('still returns the PR when policies or work items are not readable by this credential', async () => {
    const real = globalThis.fetch;
    const wrapped: typeof fetch = (input, init) => {
      const path = new URL(String(input)).pathname;
      return path.includes('/policy/evaluations') || path.includes('/wit/workitems') ? Promise.resolve(new Response('{}', { status: 403 })) : real(input, init);
    };
    const { reads, key } = await start(flavor, scenario(), { fetch: wrapped });
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.policies).toEqual([]);
    expect(d.checks).toEqual([]);
    expect(d.workItems.map((w) => w.title)).toEqual(['Work item 4101', 'Work item 4102']);
    expect(d.threads).toHaveLength(3);
  });

  it('reads only: GETs with the edition\'s api-version, policies as a preview', async () => {
    const { mock, reads, key } = await start(flavor);
    await reads.getPrDetail(key(BP, 'billing-api', 2001));
    const log = mock.requestLog.list();
    const version = flavor === 'services' ? '7.1' : '7.0';
    expect(log.every((r) => r.method === 'GET' && r.status === 200)).toBe(true);
    expect(log.find((r) => r.path.endsWith('/policy/evaluations'))?.query).toContain(`api-version=${version}-preview`);
    expect(log.find((r) => r.path.endsWith('/threads'))?.query).toContain(`api-version=${version}`);
    expect(mock.writeLog.list()).toEqual([]);
  });

  it('answers not-found for a PR, a repository or a project that is not there, and for a key of another source', async () => {
    const { reads, key, mock } = await start(flavor);
    for (const k of [key(BP, 'billing-api', 9999), key(BP, 'nope', 2001), key('Nope', 'billing-api', 2001), `ado:other.example/contoso/${BP}/billing-api!2001`]) {
      await expect(reads.getPrDetail(k as PrKey), k).rejects.toMatchObject({ code: 'not-found' });
    }
    mock.requestLog.clear();
    for (const k of [key(BP, '..', 1), key('..', 'x', 1), key(BP, 'a/b', 1)]) await expect(reads.getPrDetail(k as PrKey)).rejects.toMatchObject({ code: 'not-found' });
    expect(mock.requestLog.list()).toEqual([]);
  });

  it('says rate-limited with the retry time when throttled', async () => {
    const { mock, reads, key } = await start(flavor);
    mock.faults.add({ kind: 'throttle', retryAfterSeconds: 20 });
    const started = Date.now();
    const e = await reads.getPrDetail(key(BP, 'billing-api', 2001)).then(() => undefined, (err: unknown) => err);
    expect(e).toMatchObject({ code: 'rate-limited' });
    expect((e as { retryAt: number }).retryAt).toBeGreaterThanOrEqual(started + 19_000);
  });

  it('rejects an answer of the wrong shape naming the field, never the value', async () => {
    const real = globalThis.fetch;
    const wrapped: typeof fetch = async (input, init) => {
      const res = await real(input, init);
      if (!/\/pullRequests\/2001$/i.test(new URL(String(input)).pathname)) return res;
      const body = (await res.json()) as any;
      body.pullRequestId = 'hunter2';
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const { reads, key } = await start(flavor, scenario(), { fetch: wrapped });
    const e = await reads.getPrDetail(key(BP, 'billing-api', 2001)).then(() => undefined, (err: unknown) => err);
    expect(e).toMatchObject({ code: 'unsupported' });
    expect((e as Error).message).toMatch(/pullRequestId/);
    expect((e as Error).message).not.toContain('hunter2');
  });

  it('never returns or logs the token', async () => {
    const { reads, key, logs } = await start(flavor);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(JSON.stringify(d)).not.toContain(TOMAS);
    expect(logs.text()).not.toContain(TOMAS);
    expect(logs.text()).not.toContain(Buffer.from(`:${TOMAS}`).toString('base64'));
  });
});

describe.each<Flavor>(['services', 'server'])('external statuses, outdated threads and vote times, %s flavour', (flavor) => {
  const cs = (path: string) => ({ path, changeType: 'edit' });
  const comment = (id: number) => [{ id: 1, author: 'jun-takeda', content: `note ${id}`, publishedDate: '2026-02-26T15:18:00Z' }];
  /** Three iterations, each touching its own files; threads written on different iterations. */
  const withThreads = scenario((ado) => {
    const pr = prOf(ado, 2001);
    pr.iterations = [
      { createdDate: '2026-02-20T10:00:00Z', reason: 'create', changes: [cs('/src/A.cs'), cs('/src/B.cs')] },
      { createdDate: '2026-02-25T10:00:00Z', reason: 'push', changes: [cs('/src/A.cs')] },
      { createdDate: '2026-03-01T09:15:00Z', reason: 'push', changes: [cs('/src/C.cs')] },
    ];
    pr.threads = [
      { id: 1, filePath: '/src/A.cs', line: 3, iteration: 1, comments: comment(1) },
      { id: 2, filePath: '/src/B.cs', line: 3, iteration: 1, comments: comment(2) },
      { id: 3, filePath: '/src/A.cs', line: 3, iteration: 2, comments: comment(3) },
      { id: 4, filePath: '/src/A.cs', line: 3, iteration: 3, comments: comment(4) },
      { id: 5, comments: comment(5) },
    ];
  });
  const changeReads = (mock: MockAdo) => mock.requestLog.list().filter((r) => /\/iterations\/\d+\/changes$/.test(r.path)).map((r) => `${r.path.split('/iterations/')[1]}?${(r.query ?? '').replace(/&api-version=[^&]*/, '')}`);

  it('reads the PR\'s external statuses as checks that are not required, in the neutral states', async () => {
    const s = scenario((ado) => {
      prOf(ado, 2001).statuses = [
        { name: 'scan', genre: 'security', state: 'succeeded', createdDate: '2026-03-01T10:00:00Z' },
        { name: 'deploy-preview', state: 'pending' },
        { name: 'lint', genre: 'ci', state: 'failed' },
        { name: 'optional', genre: 'ci', state: 'notApplicable' },
      ];
    });
    const { reads, key } = await start(flavor, s);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    const ext = d.checks.filter((c) => !c.required);
    expect(ext.map((c) => [c.name, c.state])).toEqual([['security/scan', 'success'], ['external/deploy-preview', 'pending'], ['ci/lint', 'failure'], ['ci/optional', 'skipped']]);
    expect(ext.every((c) => c.revisionId === '2')).toBe(true);
    expect(d.checks.find((c) => c.name === 'billing-api-ci')).toMatchObject({ required: true }); // the policy's own check is still there
    expect((await reads.getPrDetail(key(BP, 'billing-api', 2003))).checks.every((c) => c.required)).toBe(true); // none posted, none added
  });

  it('still returns the PR when the statuses are not readable by this credential', async () => {
    const real = globalThis.fetch;
    const wrapped: typeof fetch = (input, init) => (new URL(String(input)).pathname.endsWith('/statuses') ? Promise.resolve(new Response('{}', { status: 403 })) : real(input, init));
    const { reads, key } = await start(flavor, scenario(), { fetch: wrapped });
    expect((await reads.getPrDetail(key(BP, 'billing-api', 2001))).checks.map((c) => c.name)).toEqual(['billing-api-ci']);
  });

  it('marks a thread outdated when its file changed in a later iteration than the one it was written on', async () => {
    const { reads, key } = await start(flavor, withThreads);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.threads.map((t) => [t.platformId, t.outdated])).toEqual([['1', true], ['2', false], ['3', false], ['4', false], ['5', false]]);
  });

  it('reads the changes between iterations only when a file thread is on an older iteration, and says what that costs', async () => {
    const { reads, key, mock } = await start(flavor, withThreads);
    mock.requestLog.clear();
    await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(changeReads(mock).sort()).toEqual(['2/changes?$top=1000&$skip=0&$compareTo=1', '3/changes?$top=1000&$skip=0&$compareTo=0', '3/changes?$top=1000&$skip=0&$compareTo=2'].sort());
    const quiet = await start(flavor);
    quiet.mock.requestLog.clear();
    await quiet.reads.getPrDetail(quiet.key(BP, 'billing-api', 2001));
    expect(changeReads(quiet.mock)).toHaveLength(1); // every thread is on the latest iteration: only the file list is read
  });

  it('does not call a vote stale or dated when no system thread says when it was cast', async () => {
    const { reads, key } = await start(flavor);
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    const unknown = d.votes.filter((v) => v.revisionId === undefined);
    expect(unknown.every((v) => v.stale === false && v.votedAt === d.createdAt)).toBe(true); // the PR's creation: a lower bound, never today
  });
});

describe.each<Flavor>(['services', 'server'])('change hints, %s flavour', (flavor) => {
  const hints = async (t: Awaited<ReturnType<typeof start>>, scopes: string[], since?: number) =>
    all(t.reads.changeSource(t.src, scopes, since).poll(new AbortController().signal));

  it('without a cursor: one backfill hint per open PR in the scope, oldest first, keyed by the PR\'s own last change', async () => {
    const t = await start(flavor);
    const h = await hints(t, [t.scope(BP, 'billing-api')]);
    expect(h.map((e) => [e.prKey, e.platformAt, e.eventKey, e.backfill])).toEqual([
      [t.key(BP, 'billing-api', 2001), ms('2026-03-01T09:15:00Z'), `upd:${t.key(BP, 'billing-api', 2001)}:${ms('2026-03-01T09:15:00Z')}`, true],
      [t.key(BP, 'billing-api', 2002), ms('2026-03-01T13:00:00Z'), `upd:${t.key(BP, 'billing-api', 2002)}:${ms('2026-03-01T13:00:00Z')}`, true],
      [t.key(BP, 'billing-api', 2003), ms('2026-03-02T06:00:00Z'), `upd:${t.key(BP, 'billing-api', 2003)}:${ms('2026-03-02T06:00:00Z')}`, true],
    ]);
    for (const e of h) expect(e).toMatchObject({ sourceId: 'ado-1', kind: 'pr.updated', payload: {} });
  });

  it('with a cursor: the PRs changed at or after it in any state, including those closed since', async () => {
    const t = await start(flavor);
    const scope = t.scope(BP);
    const since = ms('2026-02-10T00:00:00Z');
    const h = await hints(t, [scope], since);
    expect(h.map((e) => [num(e), e.backfill])).toEqual([
      ['2004', false], ['2012', false], ['2010', false], ['2011', false], ['2001', false], ['2002', false], ['2003', false],
    ]);
    expect(h.map((e) => e.platformAt)).toEqual([...h.map((e) => e.platformAt)].sort((a, b) => (a ?? 0) - (b ?? 0)));
    const later = await hints(t, [scope], ms('2026-03-01T10:00:00Z'));
    expect(later.map((e) => num(e))).toEqual(['2002', '2003']);
    expect(await hints(t, [scope], ms('2026-03-03T00:00:00Z'))).toEqual([]);
  });

  it('counts a thread as a change: a new comment moves the PR\'s time', async () => {
    const s = scenario((ado) => (prOf(ado, 2002).threads = [{ id: 1, comments: [{ id: 1, author: 'priya-raman', content: 'Looks early', publishedDate: '2026-03-02T09:00:00Z' }] }]));
    const t = await start(flavor, s);
    const h = await hints(t, [t.scope(BP, 'billing-api')], ms('2026-03-02T08:00:00Z'));
    expect(h.map((e) => [num(e), e.platformAt])).toEqual([['2002', ms('2026-03-02T09:00:00Z')]]);
  });

  it('reads only the scopes it is given, a project covering its repositories', async () => {
    const t = await start(flavor);
    const jobs = await (async () => {
      const nodes = await all(t.reads.discover(t.src));
      return nodes.find((n) => n.naturalKey.endsWith('/jobs'))?.platformId as string;
    })();
    const api = (await all(t.reads.discover(t.src))).find((n) => n.naturalKey.endsWith('/billing-api'))?.platformId as string;
    t.mock.requestLog.clear();
    const h = await hints(t, [t.scope(BP, 'jobs')]);
    expect(h.map((e) => num(e))).toEqual(['2010', '2011']);
    expect(t.mock.requestLog.list().some((r) => r.path.includes(api))).toBe(false);
    expect(t.mock.requestLog.list().some((r) => r.path.includes(jobs))).toBe(true);
    const whole = await hints(t, [t.scope(BP), t.scope(BP, 'jobs'), `gh:github.com/contoso`, t.scope('..'), t.scope(BP, 'a', 'b')]);
    expect(whole.map((e) => num(e)).sort()).toEqual(['2001', '2002', '2003', '2010', '2011']);
  });

  it('skips a project that is gone and keeps going', async () => {
    const t = await start(flavor);
    const h = await hints(t, [t.scope('Gone'), t.scope(BP, 'jobs')]);
    expect(h.map((e) => num(e))).toEqual(['2010', '2011']);
    expect(t.logs.text()).toContain('ado.search.skipped');
  });

  it('stops when aborted', async () => {
    const t = await start(flavor);
    const abort = new AbortController();
    abort.abort();
    expect(await all(t.reads.changeSource(t.src, [t.scope(BP)]).poll(abort.signal))).toEqual([]);
    expect(await all(t.reads.involvement(t.src, [t.scope(BP)], abort.signal))).toEqual([]);
  });

  it('is only reads', async () => {
    const t = await start(flavor);
    await hints(t, [t.scope(BP)], 0);
    expect(t.mock.writeLog.list()).toEqual([]);
    expect(t.mock.requestLog.list().every((r) => r.method === 'GET')).toBe(true);
  });
});

describe.each<Flavor>(['services', 'server'])('what the user excluded is never asked about, %s flavour @AC-F01-4.1', (flavor) => {
  const live = new AbortController().signal;
  /** Requests that name a repository, by its name or by its id (the platform's paths use either). */
  const askedAbout = async (t: Awaited<ReturnType<typeof start>>, repo: string): Promise<number> => {
    const id = (await all(t.reads.discover(t.src))).find((n) => n.naturalKey.endsWith(`/${repo}`))?.platformId as string;
    return t.mock.requestLog.count({ mentions: repo }) + t.mock.requestLog.count({ mentions: id });
  };

  it('reads a whole project as before when nothing under it is excluded', async () => {
    const t = await start(flavor);
    t.mock.requestLog.clear();
    const whole = await all(t.reads.changeSource(t.src, [t.scope(BP)], undefined, { excluded: [t.scope('Payroll')] }).poll(live));
    expect(whole.map((e) => num(e)).sort()).toEqual(['2001', '2002', '2003', '2010', '2011']);
    expect(await askedAbout(t, 'jobs')).toBeGreaterThan(0);
  });

  it('reads the included repos of a whole project one by one when one is excluded, and asks nothing about the excluded one', async () => {
    const t = await start(flavor);
    t.mock.requestLog.clear();
    const hints = await all(t.reads.changeSource(t.src, [t.scope(BP)], undefined, { excluded: [t.scope(BP, 'jobs')] }).poll(live));
    expect(hints.map((e) => num(e)).sort()).toEqual(['2001', '2002', '2003']);
    expect(await askedAbout(t, 'jobs')).toBe(0);
    expect(await askedAbout(t, 'billing-api')).toBeGreaterThan(0);

    t.mock.requestLog.clear();
    await all(t.reads.involvement(t.src, [t.scope(BP)], live, { excluded: [t.scope(BP, 'jobs')] }));
    expect(await askedAbout(t, 'jobs')).toBe(0);
  });

  it('reads nothing of a project that is excluded whole, and drops a repo named but excluded', async () => {
    const t = await start(flavor);
    t.mock.requestLog.clear();
    expect(await all(t.reads.changeSource(t.src, [t.scope(BP)], undefined, { excluded: [t.scope(BP)] }).poll(live))).toEqual([]);
    expect(await all(t.reads.changeSource(t.src, [t.scope(BP, 'jobs')], undefined, { excluded: [t.scope(BP, 'jobs')] }).poll(live))).toEqual([]);
    expect(t.mock.requestLog.count({ mentions: BP.replace(' ', '%20') })).toBe(0);
    expect(await askedAbout(t, 'jobs')).toBe(0);
  });
});

describe.each<Flavor>(['services', 'server'])('involvement, %s flavour', (flavor) => {
  const find = async (t: Awaited<ReturnType<typeof start>>, scopes: string[]) =>
    new Map((await all(t.reads.involvement(t.src, scopes, new AbortController().signal))).map((h) => [Number(h.prKey.split('!')[1]), h]));

  it('says why each open PR is there: author, review request, team request, comment', async () => {
    const t = await start(flavor);
    const hits = await find(t, [t.scope(BP)]);
    // Tomas wrote 2001, 2002 and 2010's neighbours' none; he belongs to the Billing Platform Team that 2001 and 2003 ask.
    expect([...hits.keys()].sort()).toEqual([2001, 2002, 2003]);
    expect([...(hits.get(2001)?.reasons ?? [])].sort()).toEqual(['author', 'involved', 'team-review-requested']);
    expect([...(hits.get(2002)?.reasons ?? [])]).toEqual(['author']);
    expect([...(hits.get(2003)?.reasons ?? [])]).toEqual(['team-review-requested']);
  });

  it('asks the platform\'s own reviewer and creator searches, with the user\'s id, and the teams the user belongs to', async () => {
    const s = scenario();
    const t = await start(flavor, s);
    await find(t, [t.scope(BP, 'billing-api')]);
    const me = idOf(s, 'tomas-berg');
    const queries = t.mock.requestLog.list().map((r) => String(r.query));
    expect(queries.some((q) => q.includes(`searchCriteria.creatorId=${me}`))).toBe(true);
    expect(queries.some((q) => q.includes(`searchCriteria.reviewerId=${me}`))).toBe(true);
    expect(queries.some((q) => q.includes('searchCriteria.reviewerId=') && !q.includes(me))).toBe(true);
    expect(queries.some((q) => q.includes('%24mine=true') || q.includes('$mine=true'))).toBe(true);
  });

  it('knows a person asked directly, and one who wrote a comment', async () => {
    const t = await start(flavor, scenario(), { token: 'mock-ado-pat-priya' });
    const hits = await find(t, [t.scope(BP)]);
    // Priya is also in the team that 2001 asks.
    expect([...(hits.get(2001)?.reasons ?? [])].sort()).toEqual(['involved', 'review-requested', 'team-review-requested']);
    expect(hits.has(2004)).toBe(false);
  });

  it('finds a mention in a thread by the user\'s id, in any comment, and not in a system comment', async () => {
    const s = scenario();
    const sofia = idOf(s, 'sofia-alvarez');
    prOf(s.ado, 2003).threads = [
      { id: 1, comments: [{ id: 1, author: 'jun-takeda', content: `Can you check this, @<${sofia.toUpperCase()}>?`, publishedDate: '2026-03-02T07:00:00Z' }] },
    ];
    prOf(s.ado, 2002).threads = [{ id: 1, comments: [{ id: 1, author: 'jun-takeda', content: `@<${sofia}> joined`, publishedDate: '2026-03-01T14:00:00Z', commentType: 'system' }] }];
    s.ado.tokens.push({ value: 'mock-ado-pat-sofia', identity: 'sofia-alvarez' });
    const t = await start(flavor, s, { token: 'mock-ado-pat-sofia' });
    const hits = await find(t, [t.scope(BP)]);
    // 2010 is there because Sofia reviews it and is in the team that does; 2002 is not, its mention is a system comment.
    expect([...hits.keys()].sort()).toEqual([2003, 2010]);
    expect([...(hits.get(2010)?.reasons ?? [])].sort()).toEqual(['review-requested', 'team-review-requested']);
    expect([...(hits.get(2003)?.reasons ?? [])]).toEqual(['mentioned']);
    expect(hits.get(2003)?.updatedAt).toBe(ms('2026-03-02T07:00:00Z'));
  });

  it('is only the open PRs, and only the scopes it is given', async () => {
    const t = await start(flavor);
    const api = (await all(t.reads.discover(t.src))).find((n) => n.naturalKey.endsWith('/billing-api'))?.platformId as string;
    t.mock.requestLog.clear();
    expect((await find(t, [t.scope(BP, 'jobs')])).size).toBe(0);
    expect(t.mock.requestLog.list().some((r) => r.path.includes(api))).toBe(false);
    expect((await find(t, [])).size).toBe(0);
  });

  it('is only reads, and the token never reaches a log', async () => {
    const t = await start(flavor);
    await find(t, [t.scope(BP)]);
    expect(t.mock.writeLog.list()).toEqual([]);
    expect(t.logs.text()).not.toContain(TOMAS);
  });

  it('fails with the platform\'s reason when the identity cannot be read', async () => {
    const t = await start(flavor, scenario(), { token: 'mock-ado-pat-nobody' });
    await expect(all(t.reads.involvement(t.src, [t.scope(BP)], new AbortController().signal))).rejects.toMatchObject({ code: 'unauthorized' });
  });
});

// F04 T005 (#49): the trailer lines of the PR's commits. Azure DevOps has no PR assignee, so `assignees` stays absent.
describe.each<Flavor>(['services', 'server'])('commit trailers, %s flavour', (flavor) => {
  const AGENT = 'Round each line item\n\nCo-Authored-By: Autofix Agent <agent@example.test>\nSigned-off-by: Tomas Berg';
  const withCommits = (messages: string[]) => scenario((ado) => { prOf(ado, 2001).commitMessages = messages; });
  const commitReads = (mock: MockAdo): number => mock.requestLog.list().filter((r: any) => /\/pullrequests\/2001\/commits/i.test(String(r.path))).length;

  it('keeps the trailer lines of the commits, in commit order, and leaves assignees absent', async () => {
    const { reads, key } = await start(flavor, withCommits(['Start', AGENT]));
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d.commitTrailers).toEqual(['Co-Authored-By: Autofix Agent <agent@example.test>', 'Signed-off-by: Tomas Berg']);
    expect(d).not.toHaveProperty('assignees');
  });

  it('says none, not unknown, for commits that were read and carry none', async () => {
    const { reads, key } = await start(flavor);
    expect((await reads.getPrDetail(key(BP, 'billing-api', 2001))).commitTrailers).toEqual([]);
  });

  it('leaves the trailers absent when the list cut a message, since the trailers are at its end', async () => {
    const long = `${'Explain the rounding at length. '.repeat(20)}\n\nCo-Authored-By: Autofix Agent <agent@example.test>`;
    const { reads, key } = await start(flavor, withCommits(['Start', long]));
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d).not.toHaveProperty('commitTrailers');
    expect(d.files.length).toBeGreaterThan(0);
  });

  it('keeps what an uncut commit carries even when another was cut', async () => {
    const long = `${'Explain the rounding at length. '.repeat(20)}\n\nCo-Authored-By: Hidden`;
    const { reads, key } = await start(flavor, withCommits([AGENT, long]));
    expect((await reads.getPrDetail(key(BP, 'billing-api', 2001))).commitTrailers).toEqual(['Co-Authored-By: Autofix Agent <agent@example.test>', 'Signed-off-by: Tomas Berg']);
  });

  it('reads the commits again only when the head moved', async () => {
    const { reads, key, mock } = await start(flavor, withCommits(['Start', AGENT]));
    mock.requestLog.clear();
    await reads.getPrDetail(key(BP, 'billing-api', 2001));
    await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(commitReads(mock)).toBe(1);
    const pr = (mock.world.allPrs() as any[]).find((x) => x.pr.id === 2001).pr;
    pr.iterations.push({ id: pr.iterations.length + 1, createdDate: '2026-03-02T09:00:00Z', reason: 'push', description: '', sourceCommit: 'd'.repeat(40), targetCommit: pr.iterations[0].targetCommit, changes: [] });
    await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(commitReads(mock)).toBe(2);
  });

  it('keeps what the first hundred commits carry when there are more, and says unknown when they carry nothing', async () => {
    const early = await start(flavor, withCommits([AGENT, ...Array.from({ length: 150 }, (_, i) => `Part ${i}`)]));
    expect((await early.reads.getPrDetail(early.key(BP, 'billing-api', 2001))).commitTrailers).toEqual(['Co-Authored-By: Autofix Agent <agent@example.test>', 'Signed-off-by: Tomas Berg']);
    const none = await start(flavor, withCommits(Array.from({ length: 150 }, (_, i) => `Part ${i}`)));
    expect(await none.reads.getPrDetail(none.key(BP, 'billing-api', 2001))).not.toHaveProperty('commitTrailers');
  });

  it('leaves them absent, and the PR read, when the token cannot read the commits', async () => {
    const real = globalThis.fetch;
    const refuse: typeof fetch = async (input, init) => (/\/pullrequests\/2001\/commits/i.test(String(input instanceof Request ? input.url : input)) ? new Response('{"message":"TF401019"}', { status: 403, headers: { 'content-type': 'application/json' } }) : real(input, init));
    const { reads, key } = await start(flavor, withCommits(['Start', AGENT]), { fetch: refuse });
    const d = await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(d).not.toHaveProperty('commitTrailers');
    expect(d.reviewers.length).toBeGreaterThan(0);
  });

  it('reads only: the commits are a GET', async () => {
    const { reads, key, mock } = await start(flavor, withCommits(['Start', AGENT]));
    await reads.getPrDetail(key(BP, 'billing-api', 2001));
    expect(mock.requestLog.list().filter((r: any) => /commits/i.test(String(r.path))).every((r: any) => r.method === 'GET')).toBe(true);
    expect(mock.writeLog.list()).toEqual([]);
  });
});

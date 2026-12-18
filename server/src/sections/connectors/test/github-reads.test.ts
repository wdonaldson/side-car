/* eslint-disable @typescript-eslint/no-explicit-any */
import type { PrKey, SourceRef, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createGithubConnector } from '../adapters/github/connector.js';
import { PR_DETAIL_QUERY, THREAD_COMMENTS_QUERY } from '../adapters/github/pull-request.js';
import { planScopes, scopeQualifiers } from '../adapters/github/search.js';

// F01 T010: PR detail, change hints and involvement from GitHub, mapped to the neutral model, against the mock GitHub
// (ADR-0022) in both layouts. Real requests over loopback; the mock's request log shows what was asked.

const open: MockGithub[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});
const tokens = (value = 'mock-token-priya'): TokenSource => ({ getToken: () => Promise.resolve(new Secret(value)) });
const SHA_A = 'a'.repeat(40);

/** The default scenario, with the merge requirements, statuses, linked issue and force push T010 reads. */
const scenario = (tweak: (s: any) => void = () => undefined): unknown => {
  const s = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  const web = s.repos.find((r: any) => r.name === 'web-app');
  web.branchProtection = { requiredChecks: ['build', 'ci/legacy'], requiredApprovals: 2, threadResolution: true };
  web.rulesets = [{ name: 'main rules', requiredChecks: ['lint'] }];
  const pr = web.prs.find((p: any) => p.number === 101);
  pr.statuses = [{ context: 'ci/legacy', state: 'success', createdAt: '2026-03-01T10:00:00Z' }];
  pr.linkedIssues = [{ number: 9, title: 'Filters reset', labels: ['bug'] }];
  pr.forcePushes = [{ sha: SHA_A, at: '2026-02-28T09:00:00Z' }];
  pr.reviews[0].commitSha = SHA_A;
  pr.issueComments[0].body = 'cc @priya-raman for the filter change';
  tweak(s);
  return s;
};

type Layout = 'github.com' | 'ghes';
async function start(layout: Layout, s: unknown = scenario(), over: { token?: string; fetch?: typeof fetch } = {}) {
  const logs = memoryDestination();
  const mock = await createMockGithub({ scenario: s, logDestination: memoryDestination() });
  open.push(mock);
  const url = await mock.listen(0);
  const src: SourceRef = { sourceId: 'gh-1', baseUrl: url, edition: layout };
  const connector = createGithubConnector({
    logs: createLoggerFactory({ destination: logs, level: 'debug' }),
    ...(over.fetch === undefined ? {} : { fetch: over.fetch }),
    ...(layout === 'github.com' ? { endpoints: (base: string) => ({ rest: base, graphql: `${base}/graphql` }) } : {}),
  });
  const { reads } = connector.create(src, tokens(over.token));
  const host = new URL(url).host;
  return { mock, src, reads, logs, host, key: (repo: string, n: number) => `gh:${host}/contoso/${repo}#${n}` as PrKey, scope: (repo: string) => `gh:${host}/contoso/${repo}` };
}
const all = async <T,>(it: AsyncIterable<T>): Promise<T[]> => {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
};
const live = new AbortController().signal;

describe.each<Layout>(['github.com', 'ghes'])('PR detail, %s layout', (layout) => {
  it('maps a PR to the neutral model: state, people, labels, refs and times from the platform', async () => {
    const { reads, key } = await start(layout);
    const d = await reads.getPrDetail(key('web-app', 101));
    expect(d).toMatchObject({
      prKey: key('web-app', 101), repo: 'contoso/web-app', number: 101, state: 'open', draft: false, author: { login: 'sofia-alvarez', kind: 'person', platformUserId: expect.stringMatching(/\S/) },
      baseRef: 'main', mergeable: 'mergeable', createdAt: expect.any(Number), updatedAt: Date.parse('2026-03-01T16:40:00Z'),
    });
    expect(d.platformId).toMatch(/^PR_/);
    expect(d.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(d.labels).toEqual(expect.any(Array));
    const bot = await reads.getPrDetail(key('web-app', 103));
    expect(bot.author).toMatchObject({ login: 'autofix-agent[bot]', kind: 'bot' });
  });

  it('maps requested reviewers and teams, with the user ids REST and GraphQL both use', async () => {
    const { reads, key } = await start(layout);
    const d = await reads.getPrDetail(key('web-app', 101));
    expect(d.reviewers).toMatchObject([
      { kind: 'account', login: 'priya-raman', required: false },
      { kind: 'team', login: 'contoso/web', required: false },
    ]);
    const me = await reads.getIdentity();
    expect(d.reviewers[0]?.reviewerRef).toBe(me.platformUserId);
    expect(d.threads.find((t) => t.kind === 'review')?.comments[0]?.author.platformUserId).toBe(me.platformUserId);
  });

  it('maps review threads with their comments, resolution and replies, and issue comments as threads of their own', async () => {
    const { reads, key } = await start(layout);
    const d = await reads.getPrDetail(key('web-app', 101));
    const review = d.threads.filter((t) => t.kind === 'review');
    const issue = d.threads.filter((t) => t.kind === 'issue');
    expect(review.length).toBeGreaterThan(0);
    expect(review[0]).toMatchObject({ platformId: expect.stringMatching(/^PRRT_/), path: 'src/queue/filters.ts', side: 'head', outdated: false });
    expect(review[0]?.comments.length).toBeGreaterThanOrEqual(2);
    expect(review[0]?.comments[1]?.inReplyTo).toBe(review[0]?.comments[0]?.platformId);
    expect(review[0]?.revisionId).toBe(d.headSha);
    expect(issue).toHaveLength(1);
    expect(issue[0]).toMatchObject({ resolved: false, comments: [{ author: { login: 'jun-takeda' }, body: expect.stringContaining('@priya-raman') }] });
  });

  it('reads a resolved thread with who resolved it', async () => {
    const { reads, key } = await start(layout, scenario((s) => {
      const c = s.repos.find((r: any) => r.name === 'web-app').prs.find((p: any) => p.number === 101).reviewComments;
      c[0].resolved = true;
      c[0].outdated = true;
    }));
    const t = (await reads.getPrDetail(key('web-app', 101))).threads.find((x) => x.kind === 'review');
    expect(t).toMatchObject({ resolved: true, outdated: true, resolvedBy: { login: expect.stringMatching(/\S/) } });
  });

  it('maps votes: the latest decisive review per reviewer, stale when made on an older commit', async () => {
    const { reads, key } = await start(layout);
    const d = await reads.getPrDetail(key('web-app', 101));
    expect(d.votes).toMatchObject([{ value: 'changes-requested', platformValue: 'CHANGES_REQUESTED', revisionId: SHA_A, stale: true }]);
    const other = await reads.getPrDetail(key('billing-api', 57));
    expect(other.votes).toMatchObject([{ value: 'commented', stale: false }]);
  });

  it('keeps an approval through a later plain comment from the same reviewer', async () => {
    const { reads, key } = await start(layout, scenario((s) => {
      const pr = s.repos.find((r: any) => r.name === 'web-app').prs.find((p: any) => p.number === 102);
      pr.reviews = [
        { user: 'priya-raman', state: 'APPROVED', submittedAt: '2026-03-01T10:00:00Z' },
        { user: 'priya-raman', state: 'COMMENTED', submittedAt: '2026-03-01T11:00:00Z' },
        { user: 'jun-takeda', state: 'DISMISSED', submittedAt: '2026-03-01T11:00:00Z' },
      ];
    }));
    const d = await reads.getPrDetail(key('web-app', 102));
    expect(d.votes.map((v) => [v.value, v.stale]).sort()).toEqual([['approved', false], ['none', false]]);
  });

  it('maps check runs and commit statuses to checks, marking the ones the merge requires', async () => {
    const { reads, key } = await start(layout);
    const d = await reads.getPrDetail(key('web-app', 101));
    expect(d.checks.length).toBeGreaterThanOrEqual(4);
    const legacy = d.checks.find((c) => c.name === 'ci/legacy');
    expect(legacy).toMatchObject({ state: 'success', required: true, revisionId: d.headSha });
    expect(d.checks.find((c) => c.name === 'build')?.required).toBe(true);
    // From protection (`build`, `ci/legacy`) and from the ruleset (`lint`): both are read.
    expect(d.checks.filter((c) => c.required).map((c) => c.name).sort()).toEqual(['build', 'ci/legacy', 'lint']);
    expect(new Set(d.checks.map((c) => c.name)).size).toBe(d.checks.length);
    for (const c of d.checks) expect(['pending', 'success', 'failure', 'neutral', 'skipped']).toContain(c.state);
  });

  it('turns branch protection and rulesets into policies: checks, approvals and resolved conversations, each with its state', async () => {
    const { reads, key } = await start(layout);
    const d = await reads.getPrDetail(key('web-app', 101));
    expect(d.policies.map((p) => [p.kind, p.blocking])).toEqual([['build', true], ['min-reviewers', true], ['comments-resolved', true]]);
    const min = d.policies.find((p) => p.kind === 'min-reviewers');
    expect(min).toMatchObject({ name: '2 approving reviews', state: 'failing' }); // a change was requested, none approved
    expect(d.policies.find((p) => p.kind === 'comments-resolved')?.state).toBe('pending');
  });

  it('reads rulesets alone when branch protection is hidden from the token, and no requirements when there are none', async () => {
    const hidden = await start(layout, scenario((s) => { s.repos.find((r: any) => r.name === 'web-app').protectionHidden = true; }));
    const d = await hidden.reads.getPrDetail(hidden.key('web-app', 101));
    expect(d.policies.map((p) => p.kind)).toEqual(['build']);
    const none = await start(layout);
    expect((await none.reads.getPrDetail(none.key('jobs', 12))).policies).toEqual([]);
  });

  it('maps files, closing issues and revisions (force pushes, then the head)', async () => {
    const { reads, key } = await start(layout);
    const d = await reads.getPrDetail(key('web-app', 101));
    expect(d.files.length).toBeGreaterThan(0);
    expect(d.files[0]).toMatchObject({ path: expect.any(String), status: expect.stringMatching(/^(added|modified|removed|renamed|copied)$/), revisionId: d.headSha });
    expect(d.workItems).toEqual([{ ref: 'contoso/web-app#9', title: 'Filters reset', state: 'open', type: 'issue', tags: ['bug'], url: expect.any(String) }]);
    expect(d.revisions.map((r) => [r.sha === d.headSha, r.forcePush])).toEqual([[false, true], [true, false]]);
    expect(d.revisions[0]).toMatchObject({ sha: SHA_A, pushedAt: Date.parse('2026-02-28T09:00:00Z') });
  });

  it('maps merged and closed PRs, and a conflicting one', async () => {
    const { reads, key } = await start(layout, scenario((s) => {
      const prs = s.repos.find((r: any) => r.name === 'billing-api').prs;
      prs.find((p: any) => p.number === 58).merged = true;
      s.repos.find((r: any) => r.name === 'web-app').prs.find((p: any) => p.number === 102).mergeable = false;
    }));
    expect(await reads.getPrDetail(key('billing-api', 58))).toMatchObject({ state: 'merged', mergedAt: expect.any(Number), closedAt: expect.any(Number) });
    expect((await reads.getPrDetail(key('web-app', 102))).mergeable).toBe('conflicting');
  });

  it('says not-found for a PR that is not there or a key from another host, and sends no token anywhere but the API', async () => {
    const { reads, key, mock, host } = await start(layout);
    await expect(reads.getPrDetail(key('web-app', 999))).rejects.toMatchObject({ code: 'not-found' });
    await expect(reads.getPrDetail('gh:github.com/contoso/web-app#101' as PrKey)).rejects.toMatchObject({ code: 'not-found' });
    await expect(reads.getPrDetail(`gh:${host}/../web-app#101` as PrKey)).rejects.toMatchObject({ code: 'not-found' });
    expect(mock.writeLog.list()).toEqual([]);
  });

  it('reads only: GETs, and one GraphQL query that is a POST', async () => {
    const { reads, key, mock } = await start(layout);
    mock.requestLog.clear();
    await reads.getPrDetail(key('web-app', 101));
    const log = mock.requestLog.list();
    expect(log.filter((r) => r.method !== 'GET').map((r) => r.path.replace('/api/v3', ''))).toEqual([layout === 'ghes' ? '/api/graphql' : '/graphql']);
    expect(log.every((r) => r.status === 200 || r.status === 404 || r.status === 403)).toBe(true);
    expect(mock.writeLog.list()).toEqual([]);
  });
});

describe('PR detail, failure and size', () => {
  it('maps a GraphQL not-found, rate limit and refusal to the error codes sync reads', async () => {
    const { reads, key, mock } = await start('ghes');
    mock.faults.add({ kind: 'primary-rate-limit' });
    await expect(reads.getPrDetail(key('web-app', 101))).rejects.toMatchObject({ code: 'rate-limited', retryAt: expect.any(Number) });
    expect(reads.rateBudget().remaining).toBe(0);
  });

  it('pages review threads and files however small the server makes the pages', async () => {
    const { reads, key, mock } = await start('ghes', scenario((s) => {
      const pr = s.repos.find((r: any) => r.name === 'web-app').prs.find((p: any) => p.number === 101);
      for (let i = 0; i < 120; i++) pr.reviewComments.push({ id: 50_000 + i, user: 'jun-takeda', body: `thread ${i}`, path: 'a.ts', line: i + 1, createdAt: '2026-03-01T10:00:00Z' });
      for (let i = 0; i < 130; i++) pr.files.push({ filename: `gen/f${i}.ts`, additions: 1, deletions: 0 });
    }));
    mock.faults.add({ kind: 'partial-pages', perPage: 25 });
    const d = await reads.getPrDetail(key('web-app', 101));
    expect(d.threads.filter((t) => t.kind === 'review')).toHaveLength(122); // the 120 added and the two the scenario had
    expect(new Set(d.threads.map((t) => t.platformId)).size).toBe(d.threads.length);
    expect(d.files).toHaveLength(134); // the 130 added and the scenario's own 4
  });
});

describe('long review threads', () => {
  const longThread = (n: number) => (s: any) => {
    const pr = s.repos.find((r: any) => r.name === 'web-app').prs.find((p: any) => p.number === 101);
    pr.reviewComments.push({ id: 70_000, user: 'jun-takeda', body: 'start', path: 'long.ts', line: 3, createdAt: '2026-03-01T10:00:00Z' });
    for (let i = 1; i < n; i++) pr.reviewComments.push({ id: 70_000 + i, user: i % 2 === 0 ? 'jun-takeda' : 'priya-raman', body: `reply ${i}`, path: 'long.ts', line: 3, createdAt: '2026-03-01T10:00:00Z', replyTo: 70_000 + i - 1 });
  };

  it.each(['github.com', 'ghes'] as const)('reads every comment of a thread of 250, in order, past the first 100 (%s layout)', async (layout) => {
    const { reads, key, logs } = await start(layout, scenario(longThread(250)));
    const d = await reads.getPrDetail(key('web-app', 101));
    const thread = d.threads.find((t) => t.comments[0]?.body === 'start');
    expect(thread?.comments).toHaveLength(250);
    expect(thread?.comments.map((c) => c.body)).toEqual(['start', ...Array.from({ length: 249 }, (_, i) => `reply ${i + 1}`)]);
    expect(new Set(thread?.comments.map((c) => c.platformId)).size).toBe(250);
    expect(logs.text()).not.toContain('github.thread.truncated');
  });

  it('reads one more page per 100 comments, with the cost reported, and none when no thread is long', async () => {
    const quiet = await start('ghes');
    quiet.mock.requestLog.clear();
    await quiet.reads.getPrDetail(quiet.key('web-app', 101));
    const graphqlCalls = (mock: MockGithub) => mock.requestLog.list().filter((r) => r.method === 'POST' && /graphql/.test(r.path)).length;
    expect(graphqlCalls(quiet.mock)).toBe(1);
    const long = await start('ghes', scenario(longThread(250)));
    long.mock.requestLog.clear();
    await long.reads.getPrDetail(long.key('web-app', 101));
    expect(graphqlCalls(long.mock)).toBe(3); // the PR query, then two more pages of that one thread
    expect(THREAD_COMMENTS_QUERY).toContain('rateLimit { cost limit remaining resetAt }'); // so the connector's budget counts each page like the first query
  });
});

describe('change hints', () => {
  it('hints every open PR of the scopes when there is no cursor, marked as backfill, one per PR', async () => {
    const { reads, src, scope, host } = await start('ghes');
    const hints = await all(reads.changeSource(src, [scope('web-app'), scope('jobs')]).poll(live));
    expect(hints.map((h) => h.prKey).sort()).toEqual([`gh:${host}/contoso/jobs#12`, `gh:${host}/contoso/jobs#13`, `gh:${host}/contoso/web-app#101`, `gh:${host}/contoso/web-app#102`, `gh:${host}/contoso/web-app#103`]);
    expect(hints.every((h) => h.kind === 'pr.updated' && h.backfill && /^upd:gh:/.test(h.eventKey) && typeof h.platformAt === 'number')).toBe(true);
    expect(hints[0]?.eventKey).toBe(`upd:${hints[0]?.prKey}:${hints[0]?.platformAt}`);
  });

  it('hints PRs of any state updated at or after the cursor, oldest first', async () => {
    const { reads, src, scope, mock } = await start('ghes');
    const since = Date.parse('2026-03-01T09:00:00Z');
    mock.requestLog.clear();
    const hints = await all(reads.changeSource(src, [scope('web-app'), scope('billing-api'), scope('jobs')], since).poll(live));
    expect(hints.map((h) => [h.prKey?.split('/').pop(), h.backfill])).toEqual([['billing-api#57', false], ['web-app#102', false], ['web-app#101', false], ['web-app#103', false]]);
    expect(hints.map((h) => h.platformAt)).toEqual([...hints.map((h) => h.platformAt as number)].sort((a, b) => a - b));
    expect(mock.requestLog.list().map((r) => r.path.replace('/api/v3', ''))).toEqual(['/search/issues']);
  });

  it('reads only the scopes it is given and ignores ones that are not this source\'s or not plain names', async () => {
    const { reads, src, mock } = await start('ghes');
    expect(await all(reads.changeSource(src, ['gh:elsewhere.example/acme/api', 'gh:x/a b/c', 'ado:dev.azure.com/org']).poll(live))).toEqual([]);
    expect(mock.requestLog.list()).toEqual([]);
    expect(scopeQualifiers('h', ['gh:h/acme', 'gh:h/acme/api', 'gh:h/a/b/c', 'gh:h/acme/ap i', 'gh:h/../x', 'gh:h/acme/..', 'gh:other/acme'])).toEqual(['user:acme']);
  });

  it('stops when aborted, between requests', async () => {
    const { reads, src, scope, mock } = await start('ghes');
    const abort = new AbortController();
    abort.abort();
    expect(await all(reads.changeSource(src, [scope('web-app')]).poll(abort.signal))).toEqual([]);
    expect(mock.requestLog.list()).toEqual([]);
  });

  it('puts every repo that fits into one search, and does not repeat a PR', async () => {
    const { reads, src, scope, mock } = await start('ghes');
    mock.requestLog.clear();
    const scopes = ['web-app', 'billing-api', 'jobs', 'web-app', 'jobs', 'billing-api'].map(scope);
    const hints = await all(reads.changeSource(src, scopes).poll(live));
    expect(new Set(hints.map((h) => h.eventKey)).size).toBe(hints.length);
    expect(mock.requestLog.list().length).toBe(1);
  });

  it('asks about a whole owner in one search when it is given many of its repos, and keeps only the repos it was given @AC-F01-3.1', async () => {
    const { reads, src, scope, mock } = await start('ghes');
    mock.requestLog.clear();
    // Four repos of one owner: the owner is searched, and what comes back from any other repo of it is dropped.
    const scopes = ['billing-api', 'jobs', 'ghost-1', 'ghost-2'].map(scope);
    const hints = await all(reads.changeSource(src, scopes, Date.parse('2026-03-01T09:00:00Z')).poll(live));
    const qs = mock.requestLog.list().map((r) => new URLSearchParams(r.query ?? '').get('q'));
    expect(qs).toHaveLength(1);
    expect(qs[0]).toContain('user:contoso');
    expect(qs[0]).not.toContain('repo:');
    expect(hints.map((h) => h.prKey?.split('/').slice(-2, -1)[0] === undefined ? '' : h.prKey?.split('/').pop()?.split('#')[0])).toEqual(['billing-api']);
  });
});

describe('what the user excluded is never asked about @AC-F01-4.1', () => {
  const many = (scope: (r: string) => string): string[] => ['billing-api', 'jobs', 'ghost-1', 'ghost-2'].map(scope);

  it('searches the owner whole for many repos, until something under it is excluded', async () => {
    const { reads, src, scope, mock } = await start('ghes');
    mock.requestLog.clear();
    await all(reads.involvement(src, many(scope), live));
    expect(mock.requestLog.count({ mentions: 'user%3Acontoso' })).toBeGreaterThan(0);

    mock.requestLog.clear();
    await all(reads.involvement(src, many(scope), live, { excluded: [scope('web-app')] }));
    await all(reads.changeSource(src, many(scope), undefined, { excluded: [scope('web-app')] }).poll(live));
    const searches = mock.requestLog.list().filter((r) => r.path.endsWith('/search/issues'));
    expect(searches.length).toBeGreaterThan(0);
    // No search is for the owner, so none can answer for the excluded repo.
    expect(mock.requestLog.count({ mentions: 'user%3Acontoso' })).toBe(0);
    expect(mock.requestLog.count({ mentions: 'web-app' })).toBe(0);
  });

  it('treats an excluded owner the same way', async () => {
    const { reads, src, scope, mock, host } = await start('ghes');
    mock.requestLog.clear();
    await all(reads.changeSource(src, many(scope), undefined, { excluded: [`gh:${host}/contoso`] }).poll(live));
    expect(mock.requestLog.count({ mentions: 'user%3Acontoso' })).toBe(0);
  });
});

describe('involvement', () => {
  it('finds the PRs the viewer is in, each with every reason: review requested, team requested, mentioned and involved', async () => {
    const { reads, src, scope, key } = await start('ghes');
    const hits = await all(reads.involvement(src, [scope('web-app'), scope('billing-api'), scope('jobs')], live));
    const by = new Map(hits.map((h) => [h.prKey, h]));
    expect([...by.keys()]).toEqual([key('web-app', 101)]);
    expect([...(by.get(key('web-app', 101))?.reasons ?? [])].sort()).toEqual(['involved', 'mentioned', 'review-requested', 'team-review-requested']);
    expect(by.get(key('web-app', 101))?.updatedAt).toBe(Date.parse('2026-03-01T16:40:00Z'));
  });

  it('adds authored PRs, and unions reasons across the searches', async () => {
    const { reads, src, scope, key } = await start('github.com', scenario(), { token: 'mock-token-tomas' });
    const hits = await all(reads.involvement(src, [scope('billing-api')], live));
    expect(hits.map((h) => [h.prKey, [...h.reasons].sort()])).toEqual([[key('billing-api', 57), ['author', 'involved', 'team-review-requested']]]);
  });

  it('skips the team search with no teams, and still finds the rest, when the token cannot read teams', async () => {
    const fetchNoTeams: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      if (url.pathname.endsWith('/user/teams')) return new Response(JSON.stringify({ message: 'Resource not accessible' }), { status: 403, headers: { 'content-type': 'application/json' } });
      return fetch(input, init);
    };
    const { reads, src, scope } = await start('ghes', scenario(), { fetch: fetchNoTeams });
    const hits = await all(reads.involvement(src, [scope('web-app')], live));
    expect([...(hits[0]?.reasons ?? [])].sort()).toEqual(['involved', 'mentioned', 'review-requested']);
  });

  it('reads only the scopes it is given, and nothing for none or when already aborted', async () => {
    const { reads, src, scope, mock } = await start('ghes');
    expect(await all(reads.involvement(src, [], live))).toEqual([]);
    const abort = new AbortController();
    abort.abort();
    expect(await all(reads.involvement(src, [scope('web-app')], abort.signal))).toEqual([]);
    expect(mock.requestLog.list()).toEqual([]);
    const some = await all(reads.involvement(src, [scope('jobs')], live));
    expect(some).toEqual([]);
  });

  it('sends five kinds of search for one scope and only GETs', async () => {
    const { reads, src, scope, mock } = await start('ghes');
    mock.requestLog.clear();
    await all(reads.involvement(src, [scope('web-app')], live));
    const qs = mock.requestLog.list().filter((r) => r.path.endsWith('/search/issues')).map((r) => new URLSearchParams(r.query ?? '').get('q'));
    expect(qs.map((q) => /(review-requested|team-review-requested|author|mentions|involves):/.exec(q ?? '')?.[1])).toEqual(['review-requested', 'author', 'mentions', 'involves', 'team-review-requested']);
    expect(mock.requestLog.list().every((r) => r.method === 'GET')).toBe(true);
  });
});

describe('failures the platform reports', () => {
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  /** The mock for everything but GraphQL, which answers `errors` as given. */
  const withGraphqlError = (error: { type?: string; message: string }): typeof fetch => async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    return url.pathname.endsWith('/graphql') ? json({ data: null, errors: [error] }) : fetch(input, init);
  };

  it('maps GraphQL errors to the codes sync reads: not found, refused, single sign-on, rate limited, and an unknown one', async () => {
    const cases: [{ type?: string; message: string }, string][] = [
      [{ type: 'NOT_FOUND', message: 'Could not resolve to a PullRequest' }, 'not-found'],
      [{ type: 'FORBIDDEN', message: 'Resource not accessible by personal access token' }, 'no-access'],
      [{ type: 'FORBIDDEN', message: 'Resource protected by organization SAML enforcement' }, 'sso-required'],
      [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }, 'rate-limited'],
      [{ message: 'Something odd' }, 'unsupported'],
    ];
    for (const [error, code] of cases) {
      const { reads, key } = await start('ghes', scenario(), { fetch: withGraphqlError(error) });
      const e = await reads.getPrDetail(key('web-app', 101)).catch((x: unknown) => x);
      expect(e, error.message).toMatchObject({ code });
      if (code === 'rate-limited') expect((e as { retryAt: number }).retryAt).toBeGreaterThan(Date.now() - 1);
    }
  });

  it('says a search is rate limited with the time to retry when the secondary limit answers 403 with Retry-After', async () => {
    const limited: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      return url.pathname.endsWith('/search/issues') ? json({ message: 'You have exceeded a secondary rate limit.' }, 403, { 'retry-after': '30' }) : fetch(input, init);
    };
    const { reads, src, scope } = await start('ghes', scenario(), { fetch: limited });
    const before = Date.now();
    const e = await all(reads.changeSource(src, [scope('web-app')]).poll(live)).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'rate-limited' });
    expect((e as { retryAt: number }).retryAt).toBeGreaterThanOrEqual(before + 29_000);
  });

  it('refuses an answer it cannot read, naming the field and never the value', async () => {
    const odd: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      return url.pathname.endsWith('/search/issues') ? json({ total_count: 'many', items: 'secret-looking-value' }) : fetch(input, init);
    };
    const { reads, src, scope } = await start('ghes', scenario(), { fetch: odd });
    const e = await all(reads.involvement(src, [scope('web-app')], live)).catch((x: unknown) => x as Error);
    expect(e).toMatchObject({ code: 'unsupported' });
    expect(String((e as Error).message)).not.toContain('secret-looking-value');
  });
});

describe('the rate budget', () => {
  it('follows the allowance that is closest to running out, from REST headers and the GraphQL cost', async () => {
    const { reads, key } = await start('ghes');
    const before = reads.rateBudget().remaining;
    await reads.getPrDetail(key('web-app', 101));
    const b = reads.rateBudget();
    expect(b.remaining).toBeLessThanOrEqual(before);
    expect(b.limit).toBe(5000);
    expect(b.resetAt).toBeGreaterThan(0);
  });
});

describe('what leaves no trace', () => {
  it('never puts the token in a result, a failure or a log', async () => {
    const { reads, key, logs, src, scope } = await start('ghes');
    const out: unknown[] = [await reads.getPrDetail(key('web-app', 101)), await all(reads.involvement(src, [scope('web-app')], live)), await all(reads.changeSource(src, [scope('web-app')]).poll(live))];
    const failure = await reads.getPrDetail(key('web-app', 999)).catch((e: unknown) => e);
    expect(JSON.stringify(out) + String(failure) + logs.text()).not.toContain('mock-token-priya');
  });
});


describe('which searches a set of scopes needs @AC-F01-3.1', () => {
  const H = 'git.example.test';
  const repos = (n: number, owner = 'acme') => Array.from({ length: n }, (_, i) => `gh:${H}/${owner}/service-${String(i + 1).padStart(2, '0')}`);

  it('names a few repos one by one', () => {
    expect(planScopes(H, repos(3)).queries).toEqual([repos(3).map((r) => `repo:${r.slice(`gh:${H}/`.length)}`)]);
  });

  it('searches the owner instead of four or more of its repos, and keeps only those repos', () => {
    const plan = planScopes(H, repos(50));
    expect(plan.queries).toEqual([['user:acme']]);
    expect(plan.keep('acme/service-07')).toBe(true);
    expect(plan.keep('acme/other')).toBe(false);
    expect(plan.keep('someone/service-07')).toBe(false);
  });

  it('does not search an owner whole when a repo or sub-node under it is excluded: it names the included repos instead', () => {
    const out = new Set([`gh:${H}/acme/service-03`]);
    // The scopes a poll is given already leave the excluded repo out.
    const given = repos(50).filter((r) => !out.has(r));
    const plan = planScopes(H, given, out);
    expect(plan.queries.flat().every((q) => q.startsWith('repo:'))).toBe(true);
    expect(plan.queries.flat()).toHaveLength(49);
    expect(plan.queries.flat()).not.toContain('repo:acme/service-03');
  });

  it('still searches another owner whole when the exclusion is under a different one', () => {
    const plan = planScopes(H, [...repos(5, 'acme'), ...repos(5, 'beta')], new Set([`gh:${H}/Acme/service-01`]));
    expect(plan.queries.flat().filter((q) => q.startsWith('user:'))).toEqual(['user:beta']);
    expect(plan.queries.flat().filter((q) => q.startsWith('repo:'))).toHaveLength(5);
  });

  it('keeps every repo of an owner that is given whole, and lets repos of it ride along', () => {
    const plan = planScopes(H, [`gh:${H}/acme`, `gh:${H}/acme/api`]);
    expect(plan.queries).toEqual([['user:acme']]);
    expect(plan.keep('acme/anything')).toBe(true);
  });

  it('puts several owners in one search while the query stays short', () => {
    const owners = Array.from({ length: 5 }, (_, i) => `gh:${H}/org-${i + 1}`);
    expect(planScopes(H, owners).queries).toEqual([owners.map((o) => `user:${o.slice(`gh:${H}/`.length)}`)]);
  });

  it('starts another search when one would pass the length GitHub accepts', () => {
    const many = Array.from({ length: 60 }, (_, i) => `gh:${H}/owner-with-a-long-name-${String(i + 1).padStart(3, '0')}`);
    const { queries } = planScopes(H, many);
    expect(queries.length).toBeGreaterThan(1);
    for (const q of queries) expect(q.join(' ').length).toBeLessThanOrEqual(160);
    expect(queries.flat()).toHaveLength(60);
  });

  it('drops scopes that are not this host\'s or not plain names, as before', () => {
    expect(planScopes(H, ['gh:other.example/acme', 'gh:x/a b/c', `gh:${H}/a/b/c`]).queries).toEqual([]);
  });
});

describe('a GitHub Enterprise Server source syncs the same way as github.com @AC-F01-1.4', () => {
  it('discovers the same tree, lists the same changes, finds the same involvement and reads the same PRs, over /api/v3 and /api/graphql', async () => {
    const dotcom = await start('github.com');
    const ghes = await start('ghes');
    // Two mock servers, two ports: compare with the host taken out.
    const bare = (t: typeof dotcom, text: string): string => text.split(t.host).join('HOST');
    const tree = async (t: typeof dotcom) => (await all(t.reads.discover(t.src))).map((n) => bare(t, `${n.level}:${n.naturalKey}`)).sort();
    expect(await tree(ghes)).toEqual(await tree(dotcom));
    expect((await tree(ghes)).length).toBeGreaterThan(2);

    const scopes = (t: typeof dotcom) => [t.scope('web-app'), t.scope('billing-api'), t.scope('jobs')];
    const changes = async (t: typeof dotcom) => (await all(t.reads.changeSource(t.src, scopes(t)).poll(live))).map((h) => bare(t, h.prKey ?? '')).sort();
    expect(await changes(ghes)).toEqual(await changes(dotcom));
    expect((await changes(ghes)).length).toBeGreaterThan(0);

    const involved = async (t: typeof dotcom) => (await all(t.reads.involvement(t.src, scopes(t), live))).map((h) => bare(t, `${h.prKey}:${[...h.reasons].sort().join('+')}`)).sort();
    expect(await involved(ghes)).toEqual(await involved(dotcom));

    const detail = async (t: typeof dotcom) => JSON.parse(bare(t, JSON.stringify(await t.reads.getPrDetail(t.key('web-app', 101))))) as unknown;
    expect(await detail(ghes)).toEqual(await detail(dotcom));

    // The only difference is where the requests went.
    const paths = (t: typeof dotcom) => t.mock.requestLog.list().map((r) => r.path);
    expect(paths(ghes).every((p) => p.startsWith('/api/v3/') || p === '/api/graphql')).toBe(true);
    expect(paths(dotcom).some((p) => p.startsWith('/api/v3'))).toBe(false);
  });
});

// A live check of github.com (#578) found the detail query refused: GitHub validates a query against its schema and the mock does not.
// `resolvedBy` is a `User`, so a fragment on `Bot` cannot be spread inside it (a comment's `author` is an `Actor`, where both are fine).
describe('the PR detail query against what github.com validates', () => {
  it('spreads no Bot fragment inside resolvedBy, which is a User and not an Actor', () => {
    const resolvedBy = /resolvedBy\s*\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(PR_DETAIL_QUERY)?.[1] ?? '';
    expect(resolvedBy).toContain('login');
    expect(resolvedBy).not.toMatch(/on\s+Bot/);
  });
});

// F04 T004 (#49): who the platform lists as assigned, and the trailer lines of the PR's commits.
describe.each<Layout>(['github.com', 'ghes'])('assignees and commit trailers, %s layout', (layout) => {
  const AGENT = 'Add the filter\n\nCo-Authored-By: Autofix Agent <agent@example.test>\nSigned-off-by: Priya Raman';
  const withProvenance = (tweak: (pr: any) => void = () => undefined) => scenario((s) => {
    const pr = s.repos.find((r: any) => r.name === 'web-app').prs.find((p: any) => p.number === 101);
    pr.assignees = ['priya-raman', 'autofix-agent[bot]'];
    pr.commitMessages = ['Start the filter', AGENT];
    tweak(pr);
  });
  const commitReads = (mock: MockGithub): number => mock.requestLog.list().filter((r) => /\/pulls\/101\/commits/.test(r.path)).length;

  it('maps the assignees with their kinds, in order, and an empty list when there are none', async () => {
    const { reads, key } = await start(layout, withProvenance());
    expect((await reads.getPrDetail(key('web-app', 101))).assignees).toEqual([
      { platformUserId: expect.stringMatching(/\S/), login: 'priya-raman', kind: 'person' },
      { platformUserId: expect.stringMatching(/\S/), login: 'autofix-agent[bot]', kind: 'bot' },
    ]);
    const none = await start(layout);
    expect((await none.reads.getPrDetail(none.key('web-app', 102))).assignees).toEqual([]);
  });

  it('keeps the trailer lines of the commits, in commit order, and nothing else of the messages', async () => {
    const { reads, key } = await start(layout, withProvenance());
    expect((await reads.getPrDetail(key('web-app', 101))).commitTrailers).toEqual(['Co-Authored-By: Autofix Agent <agent@example.test>', 'Signed-off-by: Priya Raman']);
  });

  it('says none, not unknown, for commits that were read and carry none', async () => {
    const { reads, key } = await start(layout);
    expect((await reads.getPrDetail(key('web-app', 101))).commitTrailers).toEqual([]);
  });

  it('reads the commits again only when the head moved, however often the PR is read', async () => {
    const { reads, key, mock } = await start(layout, withProvenance());
    mock.requestLog.clear();
    await reads.getPrDetail(key('web-app', 101));
    const again = await reads.getPrDetail(key('web-app', 101));
    expect(commitReads(mock)).toBe(1);
    expect(again.commitTrailers).toEqual(['Co-Authored-By: Autofix Agent <agent@example.test>', 'Signed-off-by: Priya Raman']);
    // The head moves: the next read asks again.
    const pr = mock.world.repo('contoso', 'web-app')?.prs.find((p) => p.number === 101);
    expect(pr).toBeDefined();
    (pr as { headSha: string }).headSha = 'c'.repeat(40);
    await reads.getPrDetail(key('web-app', 101));
    expect(commitReads(mock)).toBe(2);
  });

  it('leaves the trailers absent, and the rest of the PR read, when the rate reserve is nearly gone', async () => {
    const real = globalThis.fetch;
    const low: typeof fetch = async (input, init) => {
      const res = await real(input, init);
      const headers = new Headers(res.headers);
      headers.set('x-ratelimit-remaining', '100');
      headers.set('x-ratelimit-limit', '5000');
      return new Response(res.body, { status: res.status, headers });
    };
    const { reads, key, mock } = await start(layout, withProvenance(), { fetch: low });
    mock.requestLog.clear();
    const d = await reads.getPrDetail(key('web-app', 101));
    expect(d).not.toHaveProperty('commitTrailers');
    expect(d.assignees).toHaveLength(2);
    expect(d.files.length).toBeGreaterThan(0);
    expect(commitReads(mock)).toBe(0);
  });

  it('leaves them absent, and the PR read, when the token cannot read the commits', async () => {
    const real = globalThis.fetch;
    const refuse: typeof fetch = async (input, init) => (/\/pulls\/101\/commits/.test(String(input instanceof Request ? input.url : input)) ? new Response('{"message":"Forbidden"}', { status: 403, headers: { 'content-type': 'application/json' } }) : real(input, init));
    const { reads, key } = await start(layout, withProvenance(), { fetch: refuse });
    const d = await reads.getPrDetail(key('web-app', 101));
    expect(d).not.toHaveProperty('commitTrailers');
    expect(d.reviewers).toBeDefined();
  });

  it('keeps what the first hundred commits carry when there are more, and says unknown when they carry nothing', async () => {
    const many = (last: string) => withProvenance((pr) => { pr.commitMessages = [...Array.from({ length: 120 }, (_, i) => `Part ${i}`).slice(0, 119), last]; });
    const none = await start(layout, many('Part 119'));
    await expect(none.reads.getPrDetail(none.key('web-app', 101))).resolves.not.toHaveProperty('commitTrailers');
    const early = await start(layout, withProvenance((pr) => { pr.commitMessages = [AGENT, ...Array.from({ length: 150 }, (_, i) => `Part ${i}`)]; }));
    expect((await early.reads.getPrDetail(early.key('web-app', 101))).commitTrailers).toEqual(['Co-Authored-By: Autofix Agent <agent@example.test>', 'Signed-off-by: Priya Raman']);
  });

  it('reads only: the commits are a GET', async () => {
    const { reads, key, mock } = await start(layout, withProvenance());
    await reads.getPrDetail(key('web-app', 101));
    expect(mock.requestLog.list().filter((r) => /commits/.test(r.path)).every((r) => r.method === 'GET')).toBe(true);
    expect(mock.writeLog.list()).toEqual([]);
  });
});

describe('the commits memory outlives a client', () => {
  it('is kept per source, so a second client of the same source does not ask for the commits of a PR whose head did not move', async () => {
    const s = scenario((x) => {
      const pr = x.repos.find((r: any) => r.name === 'web-app').prs.find((p: any) => p.number === 101);
      pr.commitMessages = ['Start', 'Add\n\nCo-Authored-By: Autofix Agent <agent@example.test>'];
    });
    const mock = await createMockGithub({ scenario: s, logDestination: memoryDestination() });
    open.push(mock);
    const url = await mock.listen(0);
    const src: SourceRef = { sourceId: 'gh-same', baseUrl: url, edition: 'ghes' };
    const connector = createGithubConnector({ logs: createLoggerFactory({ destination: memoryDestination(), level: 'debug' }) });
    const host = new URL(url).host;
    const key = `gh:${host}/contoso/web-app#101` as PrKey;
    const reads = (): number => mock.requestLog.list().filter((r) => /\/pulls\/101\/commits/.test(r.path)).length;
    mock.requestLog.clear();
    await connector.create(src, tokens()).reads.getPrDetail(key);
    const second = await connector.create(src, tokens()).reads.getPrDetail(key);
    expect(reads()).toBe(1);
    expect(second.commitTrailers).toEqual(['Co-Authored-By: Autofix Agent <agent@example.test>']);
    await connector.create({ ...src, sourceId: 'gh-other' }, tokens()).reads.getPrDetail(key);
    expect(reads()).toBe(2);
  });
});

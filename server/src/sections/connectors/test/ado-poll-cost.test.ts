/* eslint-disable @typescript-eslint/no-explicit-any */
import type { InvolvementHit, PrKey, SourceRef } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createAdoConnector } from '../adapters/ado/connector.js';
import { THREAD_MAX_AGE_MS } from '../adapters/ado/search.js';

// F01 T053 (#577): what a steady Azure DevOps poll costs. Azure DevOps has no "updated since" filter and the PR list says nothing
// of comments (the published PullRequest fields move on a push, a vote, a label, a title or a merge status, never on a comment),
// so a poll reads a PR's threads when the list shows the PR moved, and otherwise at most every THREAD_MAX_AGE_MS. Every poll
// here is also run by a connector with no memory, and the two must say the same.

const TOMAS = 'mock-ado-pat-tomas';
const FIVE = 5 * 60_000;
/** Less than a quarter of the age window: no PR's turn can come, whatever its key, so only what the list shows moving is read. */
const SOON = 3 * 60_000;
const T0 = Date.parse('2026-03-02T10:00:00Z');
const open: MockAdo[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

const scenario = (tweak: (ado: any) => void = () => undefined): any => {
  const s = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  tweak(s.ado);
  return s;
};

async function start(s: unknown) {
  const mock = await createMockAdo({ scenario: s, flavor: 'services', logDestination: memoryDestination() });
  open.push(mock);
  const url = await mock.listen(0);
  const src: SourceRef = { sourceId: 'ado-1', baseUrl: `${url}/contoso`, edition: 'ado-services' };
  const clock = { t: T0 };
  const make = () => createAdoConnector({ logs: createLoggerFactory({ destination: memoryDestination() }), now: () => clock.t });
  const kept = make();
  const tokens = { getToken: () => Promise.resolve(new Secret(TOMAS)) };
  const host = `${new URL(url).host}/contoso`;
  /** One poll as sync makes it: the change hints since the cursor and the involvement of the same scopes. */
  const poll = async (connector: ReturnType<typeof make>, scopes: string[], since?: number) => {
    const { reads } = connector.create(src, tokens);
    const signal = new AbortController().signal;
    const hints: string[] = [];
    for await (const h of reads.changeSource(src, scopes, since).poll(signal)) hints.push(`${h.prKey}@${h.platformAt}`);
    const involved: InvolvementHit[] = [];
    for await (const h of reads.involvement(src, scopes, signal)) involved.push(h);
    return { hints: hints.sort(), involved: involved.map((h) => `${h.prKey}:${[...h.reasons].sort().join('+')}@${h.updatedAt}`).sort() };
  };
  /** The same poll by a connector that remembers nothing: what the memory must not change. */
  const fresh = (scopes: string[], since?: number) => poll(make(), scopes, since);
  const asked = (what: string): number => mock.requestLog.count({ mentions: what });
  return { mock, src, kept, clock, host, poll, fresh, asked, key: (project: string, repo: string, id: number) => `ado:${host}/${project}/${repo}!${id}` as PrKey, scope: (...p: string[]) => `ado:${host}/${p.join('/')}` };
}

const BP = 'Billing Platform';
const prOf = (mock: MockAdo, id: number): any => mock.world.allPrs().find((x) => x.pr.id === id)?.pr;

describe('a steady Azure DevOps poll @AC-F01-3.1', () => {
  it('reads a quiet PR once, then says the same as a connector with no memory without reading it again', async () => {
    const t = await start(scenario());
    const scopes = [t.scope(BP)];
    const first = await t.poll(t.kept, scopes);
    expect(first).toEqual(await t.fresh(scopes));
    expect(t.asked('/threads')).toBeGreaterThan(0);

    t.mock.requestLog.clear();
    t.clock.t += SOON;
    const since = T0 - FIVE;
    const second = await t.poll(t.kept, scopes, since);
    expect(t.asked('/threads')).toBe(0);
    expect(t.asked('/iterations')).toBe(0);
    expect(second).toEqual(await t.fresh(scopes, since));
  });

  it('reads a PR again at once when the list shows it moved: a push, a vote, a new label', async () => {
    const t = await start(scenario());
    const scopes = [t.scope(BP)];
    await t.poll(t.kept, scopes);
    const pr = prOf(t.mock, 2001);
    pr.iterations.push({ ...pr.iterations.at(-1), id: pr.iterations.length + 1, createdDate: '2026-03-02T10:02:00Z', reason: 'push', sourceCommit: 'abcdef0123456789abcdef0123456789abcdef01' });
    t.clock.t += SOON;
    t.mock.requestLog.clear();
    const since = T0 - FIVE;
    const pushed = await t.poll(t.kept, scopes, since);
    // Only the PR that moved was read, once: the hints and the involvement share the read.
    expect(t.mock.requestLog.count({ mentions: '/pullRequests/2001/threads' })).toBe(1);
    expect(t.mock.requestLog.count({ mentions: '/pullRequests/2002/threads' })).toBe(0);
    // Involvement says the same as a connector that remembers nothing; the hints hold everything that one has, and the PR that moved is owed one
    // whatever its times say (the sync cycle tests, `server/test/sync-ado-late-reads.test.ts`, follow it to the cache).
    const same = await t.fresh(scopes, since);
    expect(pushed.involved).toEqual(same.involved);
    expect(pushed.hints.filter((h) => same.hints.includes(h))).toEqual(same.hints);

    prOf(t.mock, 2002).reviewers.push({ identity: 'sofia-alvarez', vote: 10, isRequired: false });
    prOf(t.mock, 2003).labels.push('needs-docs');
    t.clock.t += SOON;
    t.mock.requestLog.clear();
    const moved = await t.poll(t.kept, scopes, since);
    expect(t.mock.requestLog.count({ mentions: '/pullRequests/2002/threads' })).toBe(1);
    expect(t.mock.requestLog.count({ mentions: '/pullRequests/2003/threads' })).toBe(1);
    expect(t.mock.requestLog.count({ mentions: '/pullRequests/2001/threads' })).toBe(0);
    expect(moved.involved).toEqual((await t.fresh(scopes, since)).involved);
    for (const id of [2002, 2003]) expect(moved.hints.some((h) => h.includes(`!${id}@`)), `a hint for ${id}`).toBe(true);
  });

  it('sees a comment within THREAD_MAX_AGE_MS, which is the longest a comment can wait', async () => {
    const t = await start(scenario());
    const scopes = [t.scope(BP)];
    await t.poll(t.kept, scopes);
    const pr = prOf(t.mock, 2001);
    const posted = T0 + FIVE;
    pr.threads.push({ id: 900, status: 'active', filePath: null, line: null, iteration: null, properties: {}, comments: [{ id: 1, parentCommentId: 0, author: 'jun-takeda', content: 'Ping @tomas', publishedDate: new Date(posted).toISOString().replace('.000Z', 'Z'), commentType: 'text' }] });
    let seenAfter = -1;
    for (let polls = 1; polls * FIVE <= THREAD_MAX_AGE_MS + FIVE; polls += 1) {
      t.clock.t = T0 + polls * FIVE;
      const got = await t.poll(t.kept, scopes, T0);
      if (got.hints.some((h) => h.includes('!2001@') && Number(h.split('@')[1]) >= posted)) {
        seenAfter = polls * FIVE;
        expect(got).toEqual(await t.fresh(scopes, T0));
        break;
      }
    }
    expect(seenAfter).toBeGreaterThan(0);
    // From the comment (posted at +5 minutes) to the poll that saw it: no more than the age limit and one interval.
    expect(seenAfter - FIVE).toBeLessThanOrEqual(THREAD_MAX_AGE_MS + FIVE);
  });

  it('keeps why the user is involved across polls that skip the read (a mention is not forgotten)', async () => {
    const t = await start(scenario());
    const scopes = [t.scope(BP)];
    const first = await t.poll(t.kept, scopes);
    t.clock.t += SOON;
    t.mock.requestLog.clear();
    const second = await t.poll(t.kept, scopes, T0 - FIVE);
    expect(t.asked('/threads')).toBe(0);
    expect(second.involved).toEqual(first.involved);
  });
});

describe('at user scale, 500 open PRs in 50 repos @AC-F01-3.1', () => {
  const big = (): any => scenario((ado) => {
    ado.projects = [{
      name: BP, description: '', workItems: [], teams: [], policies: [],
      repos: Array.from({ length: 50 }, (_, r) => ({
        name: `service-${String(r + 1).padStart(2, '0')}`, files: {},
        prs: Array.from({ length: 10 }, (_, p) => ({
          id: 10_000 + r * 10 + p, title: `Change ${p + 1} in service ${r + 1}`, description: 'x', createdBy: 'tomas-berg', sourceBranch: `feature/c-${p}`,
          creationDate: '2026-02-20T10:00:00Z', mergeStatus: 'succeeded', labels: [], reviewers: [{ identity: 'priya-raman', vote: 0 }],
          iterations: [{ createdDate: '2026-02-20T10:00:00Z', reason: 'create', description: 'first', changes: [] }],
          threads: [{ id: 1, status: 'active', comments: [{ id: 1, author: 'tomas-berg', content: 'hello', publishedDate: '2026-02-21T10:00:00Z' }] }],
        })),
      })),
    }];
  });

  it('spends a bounded number of requests that does not follow the open PR count: a poll costs about what the repos cost, plus the PRs whose turn it is', async () => {
    const t = await start(big());
    // Sync hands the connector repo scopes: fifty of them.
    const scopes = Array.from({ length: 50 }, (_, r) => t.scope(BP, `service-${String(r + 1).padStart(2, '0')}`));
    const first = await t.poll(t.kept, scopes);
    const firstCost = t.mock.requestLog.list().length;
    expect(first.hints.length).toBe(500);

    // Three more polls cover one full age window: every PR gets its turn once.
    const costs: number[] = [];
    for (let i = 1; i <= 3; i += 1) {
      t.clock.t += FIVE;
      t.mock.requestLog.clear();
      await t.poll(t.kept, scopes, T0 - FIVE);
      costs.push(t.mock.requestLog.list().length);
    }
    // A repo costs its lists and searches (8 at most); a PR costs one thread read once per age window, so a poll reads the PRs whose turn
    // it is: under 60% of them at most. Before this, a steady poll cost about ten requests for each open PR (5,000 here), every time.
    const bound = 50 * 8 + Math.ceil(500 * 0.6);
    for (const c of costs) expect(c).toBeLessThanOrEqual(bound);
    // The first poll reads every PR once (its iterations and its threads); a steady one is well under it.
    expect(Math.max(...costs)).toBeLessThan(firstCost * 0.6);
  }, 120_000);
});

import type { Principal, Ulid } from '@prdash/contracts';
import { QUEUE_VIEW_IDS, createApiClient, type QueueViewId } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../../app.js';
import { DEFAULT_PAGE, MAX_PAGE, byRank, matchesText, toItem, type QueueReadPort, type QueueRecord } from '../index.js';
import { createQueue, selectQueue } from './views-support.js';

// The Full queue read model (F02 T002): view selection, filters, ordering, paging and counts over what a read port hands
// over. Hand-built records here; the 50-PR fixture adapter is T003.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };

function record(over: Partial<QueueRecord> & Pick<QueueRecord, 'prKey'>): QueueRecord {
  return {
    source: 'github',
    org: 'contoso',
    repo: 'contoso/docs-site',
    number: 1,
    title: 'A title',
    url: 'https://github.example/contoso/docs-site/pull/1',
    author: { kind: 'human', name: 'Riley Quinn' },
    waitHours: 5,
    p75Hours: 24,
    p75From: 'team',
    size: { added: 10, deleted: 2, files: 1, budget: 1000 },
    risk: 'low',
    riskFrom: 'docs/**',
    ai: { state: 'not-run' },
    checks: 'pass',
    approvals: { have: 0, need: 1 },
    openThreads: 0,
    conflict: false,
    newCommits: 0,
    repliesWaiting: 0,
    score: 10,
    factors: [{ label: 'Waiting', points: 10 }],
    // Asked of me and not yet answered: in "Waiting on me" unless a test says otherwise.
    facts: { requestedMe: true, requestedTeam: false, lastPushAt: 0, mentionsMe: false, authoredByMe: false },
    ...over,
  };
}

const many = (n: number, over: (i: number) => Partial<QueueRecord> = () => ({})): QueueRecord[] =>
  Array.from({ length: n }, (_, i) => record({ prKey: `github:contoso/docs-site#${i + 1}`, number: i + 1, score: 100 - i, ...over(i) }));

describe('ordering', () => {
  it('@AC-F02-1.4 sorts by score descending, then the longer wait, then the lower number, then the key', () => {
    const a = record({ prKey: 'a', score: 50, waitHours: 5, number: 9 });
    const b = record({ prKey: 'b', score: 50, waitHours: 9, number: 8 });
    const c = record({ prKey: 'c', score: 50, waitHours: 9, number: 3 });
    const d = record({ prKey: 'd', score: 70, waitHours: 1, number: 1 });
    const e = record({ prKey: 'e', score: 50, waitHours: 9, number: 3 });
    expect([a, b, c, d, e].sort(byRank).map((r) => r.prKey)).toEqual(['d', 'c', 'e', 'b', 'a']);
  });

  it('@AC-F02-1.4 gives the same order on every call, whatever order the port returns', () => {
    const rows = many(8, (i) => ({ score: 10 + (i % 2), waitHours: 3 }));
    const forward = selectQueue(rows, { view: 'all' }).items.map((i) => i.prKey);
    expect(selectQueue([...rows].reverse(), { view: 'all' }).items.map((i) => i.prKey)).toEqual(forward);
    expect(selectQueue(rows, { view: 'all' }).items.map((i) => i.prKey)).toEqual(forward);
  });

  it('defaults to the view "Waiting on me"', () => {
    expect(selectQueue([], {}).view).toBe('mine');
  });
});

describe('views', () => {
  const notMine = { requestedMe: false, requestedTeam: false, lastPushAt: 0, mentionsMe: false, authoredByMe: false };
  const rows = [
    record({ prKey: 'a', number: 1 }),
    record({ prKey: 'b', number: 2, waitHours: 30, facts: notMine }),
    record({ prKey: 'c', number: 3, source: 'ado', org: 'Billing', repo: 'Billing/api' }),
  ];

  it('lists every view in the sidebar order with its own label, group and hint', () => {
    const page = selectQueue(rows, {});
    expect(page.views.map((v) => v.id)).toEqual([...QUEUE_VIEW_IDS]);
    for (const v of page.views) expect([v.label, v.hint].every((t) => t.length > 0), v.id).toBe(true);
    expect(page.views.map((v) => v.group)).toEqual(expect.arrayContaining(['My queue', 'Attention', 'Sources']));
  });

  it('@AC-F02-3.1 counts each view as the rows it shows unfiltered, and the counts ignore the filters', () => {
    const page = selectQueue(rows, {});
    for (const v of page.views) expect(selectQueue(rows, { view: v.id as QueueViewId }).total, v.id).toBe(v.count);
    expect(page.views.find((v) => v.id === 'mine')?.count).toBe(2);
    expect(selectQueue(rows, { source: 'ado', risk: 'high', q: 'zzz' }).views).toEqual(page.views);
  });

  it('says how many open PRs there are in all, whatever the view and filters', () => {
    expect(selectQueue(rows, { view: 'stale', source: 'ado' }).all).toBe(3);
    expect(selectQueue([], {}).all).toBe(0);
  });

  it('shows only the PRs of the view, and says which view it is', () => {
    const page = selectQueue(rows, { view: 'stale' });
    expect(page.items.map((i) => i.prKey)).toEqual(['b']);
    expect(page.view).toBe('stale');
  });
});

describe('filters and search', () => {
  const rows = [
    record({ prKey: 'a', number: 4821, title: 'Pro-rate mid-cycle upgrades', repo: 'contoso/billing-api', risk: 'high', author: { kind: 'human', name: 'Sam Rivera' }, workItem: 'AB#18233' }),
    record({ prKey: 'b', number: 2290, title: 'Bump the linter', source: 'ado', org: 'Fabrikam', repo: 'Fabrikam/web', author: { kind: 'agent', agent: 'dep-bot', directedBy: 'Marcus Lee' }, facts: { requestedMe: false, requestedTeam: false, lastPushAt: 0, mentionsMe: false, authoredByMe: false } }),
    record({ prKey: 'c', number: 77, title: 'Docs: fix a typo', risk: 'low', workItem: 'AB#18233', searchText: 'rollback runbook mentioned in a review comment' }),
  ];

  it('@AC-F02-4.1 finds text in the title, repo, number, author, directing human or work item: every word, any case', () => {
    const ids = (q: string) => selectQueue(rows, { q }).items.map((i) => i.number).sort((x, y) => x - y);
    expect(ids('PRO-RATE mid-cycle')).toEqual([4821]);
    expect(ids('billing-api')).toEqual([4821]);
    expect(ids('2290')).toEqual([2290]);
    expect(ids('#2290')).toEqual([2290]);
    expect(ids('sam rivera')).toEqual([4821]);
    expect(ids('marcus')).toEqual([2290]);
    expect(ids('AB#18233')).toEqual([77, 4821]);
    expect(ids('nothing like this')).toEqual([]);
  });

  it('@AC-F02-4.1 searches every open PR, not only the current view, and matches cached comment text', () => {
    expect(selectQueue(rows, { view: 'stale', q: 'linter' }).items.map((i) => i.number)).toEqual([2290]);
    expect(selectQueue(rows, { view: 'gh', q: 'runbook' }).items.map((i) => i.number)).toEqual([77]);
  });

  it('keeps the view when there is no search text, even if the text is only spaces', () => {
    expect(selectQueue(rows, { view: 'mine', q: '   ' }).items.map((i) => i.prKey).sort()).toEqual(['a', 'c']);
  });

  it('filters by source, risk and author kind, and the filters combine with each other and with a search', () => {
    expect(selectQueue(rows, { view: 'all', source: 'ado' }).items.map((i) => i.number)).toEqual([2290]);
    expect(selectQueue(rows, { view: 'all', risk: 'high' }).items.map((i) => i.number)).toEqual([4821]);
    expect(selectQueue(rows, { view: 'all', author: 'agent' }).items.map((i) => i.number)).toEqual([2290]);
    expect(selectQueue(rows, { view: 'all', risk: 'high', author: 'agent' }).total).toBe(0);
    expect(selectQueue(rows, { q: 'AB#18233', risk: 'low' }).items.map((i) => i.number)).toEqual([77]);
  });

  it('matchesText takes no text as a match', () => {
    expect(matchesText(rows[0] as QueueRecord, undefined)).toBe(true);
    expect(matchesText(rows[0] as QueueRecord, '')).toBe(true);
  });
});

describe('paging', () => {
  const rows = many(30);

  it('pages by limit and offset, and total is the count before paging', () => {
    const first = selectQueue(rows, { view: 'all', limit: '10' });
    expect(first.items).toHaveLength(10);
    expect(first.total).toBe(30);
    const second = selectQueue(rows, { view: 'all', limit: '10', offset: '10' });
    expect(second.items.map((i) => i.number)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(selectQueue(rows, { view: 'all', limit: '10', offset: '25' }).items).toHaveLength(5);
    expect(selectQueue(rows, { view: 'all', limit: '10', offset: '99' }).items).toEqual([]);
  });

  it('has a default page and a cap', () => {
    const big = many(MAX_PAGE + 20);
    expect(selectQueue(big, { view: 'all' }).items).toHaveLength(DEFAULT_PAGE);
    expect(selectQueue(big, { view: 'all', limit: '100000' }).items).toHaveLength(MAX_PAGE);
    expect(selectQueue(rows, { view: 'all', limit: '0' }).items).toHaveLength(1);
    expect(selectQueue(rows, { view: 'all', offset: '-5', limit: '2' }).items.map((i) => i.number)).toEqual([1, 2]);
  });

  it('gives a client the item without its internal view list or search text', () => {
    const [first] = selectQueue([record({ prKey: 'a', searchText: 'secret text' })], { view: 'all' }).items;
    expect(first).not.toHaveProperty('facts');
    expect(first).not.toHaveProperty('searchText');
    expect(toItem(record({ prKey: 'a' }))).not.toHaveProperty('facts');
  });
});

describe('createQueue', () => {
  it('asks the port for this user and selects from what it returns', async () => {
    const asked: Principal[] = [];
    const port: QueueReadPort = { list: async (who) => (asked.push(who), many(3)) };
    const page = await createQueue({ port }).select(me, { view: 'mine' });
    expect(asked).toEqual([me]);
    expect(page.items).toHaveLength(3);
  });
});

describe('GET /api/v1/queue', () => {
  async function client(rows: readonly QueueRecord[]) {
    const port: QueueReadPort = { list: async () => rows };
    const app = await buildApp({ token: 't', webRoot: '/nonexistent-web-root', queue: { queue: createQueue({ port }), principal: me } });
    const api = createApiClient({
      fetch: (async (url: string) => {
        const res = await app.inject({ url, cookies: { prdash_token_80: 't' } });
        return new Response(res.body, { status: res.statusCode });
      }) as typeof fetch,
    });
    return { app, api };
  }

  it('answers with the typed queue, and the client sends only what is set', async () => {
    const { app, api } = await client([record({ prKey: 'a', waitHours: 30, source: 'ado' }), record({ prKey: 'b', waitHours: 30 }), record({ prKey: 'c' })]);
    const page = await api.queue({ view: 'stale', source: 'ado' });
    expect(page.view).toBe('stale');
    expect(page.items.map((i) => i.prKey)).toEqual(['a']);
    expect((await api.queue()).view).toBe('mine');
    await app.close();
  });

  it('says a view that is not an enabled view criterion is not found (404), and a name that cannot be a view id is a 400', async () => {
    const { app } = await client([]);
    for (const view of ['everything', 'view.custom.deleted-long-ago']) {
      const res = await app.inject({ url: `/api/v1/queue?view=${view}`, cookies: { prdash_token_80: 't' } });
      expect([res.statusCode, (res.json() as { error?: string }).error], view).toEqual([404, 'unknown-view']);
    }
    expect((await app.inject({ url: '/api/v1/queue?view=Not%20A%20View!', cookies: { prdash_token_80: 't' } })).statusCode).toBe(400);
    await app.close();
  });

  it('refuses an unknown filter with a 400, and is read-only: any other method is a 404', async () => {
    const { app } = await client([]);
    for (const url of ['/api/v1/queue?risk=extreme', '/api/v1/queue?nonsense=1', '/api/v1/queue?limit=ten']) {
      expect((await app.inject({ url, cookies: { prdash_token_80: 't' } })).statusCode, url).toBe(400);
    }
    for (const method of ['POST', 'PUT', 'DELETE'] as const) {
      expect((await app.inject({ method, url: '/api/v1/queue', cookies: { prdash_token_80: 't' }, payload: {} })).statusCode, method).toBe(404);
    }
    expect((await app.inject({ url: '/api/v1/queue' })).statusCode).toBe(401);
    await app.close();
  });

  it('has no queue route unless the caller composes it', async () => {
    const bare = await buildApp({ token: 't', webRoot: '/nonexistent-web-root' });
    expect((await bare.inject({ url: '/api/v1/queue', cookies: { prdash_token_80: 't' } })).statusCode).toBe(404);
    await bare.close();
  });
});

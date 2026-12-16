import type { Principal, Ulid } from '@prdash/contracts';
import { QueueItem, QUEUE_VIEW_IDS, createApiClient, type QueueResponse } from '@prdash/shared';
import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../../app.js';
import { createFixtureQueuePort, DEV_QUEUE_PRINCIPAL } from '../adapters/fixture-queue.js';
import { byRank, createQueue, selectQueue, type QueueRecord } from '../domain/queue.js';

// The Full queue read model (F02 US1 to US3). The F02 spec is not pulled yet, so the AC ids are in the titles.
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const me: Principal = { id: 'me' as Ulid, kind: 'local' };

async function fixture(): Promise<readonly QueueRecord[]> {
  return createFixtureQueuePort(NOW).list(me);
}

function record(over: Partial<QueueRecord> & Pick<QueueRecord, 'prKey'>): QueueRecord {
  return {
    source: 'github', org: 'acme', repo: 'acme/docs-site', number: 1, title: 'A title', url: 'https://github.com/acme/docs-site/pull/1', author: { kind: 'human', name: 'Sofia A.' }, waitHours: 5, p75Hours: 12,
    p75From: 'team', size: { added: 10, deleted: 2, files: 1, budget: 1000 }, risk: 'low', riskFrom: 'docs/**', ai: { state: 'not-run' }, checks: 'pass', approvals: { have: 0, need: 1 }, openThreads: 0,
    conflict: false, newCommits: 0, repliesWaiting: 0, score: 10, factors: [{ label: 'Waiting', points: 10 }], views: ['all', 'mine'], ...over,
  };
}

describe('the fixture', () => {
  it('has 50 PRs across three GitHub organisations and two Azure DevOps projects, each a valid QueueItem', async () => {
    const all = await fixture();
    expect(all).toHaveLength(50);
    expect(new Set(all.filter((r) => r.source === 'github').map((r) => r.org)).size).toBe(3);
    expect(new Set(all.filter((r) => r.source === 'ado').map((r) => r.org)).size).toBe(2);
    expect(new Set(all.map((r) => r.prKey)).size).toBe(50);
    for (const r of all) {
      const { views, ...item } = r;
      expect(views.length).toBeGreaterThan(0);
      expect(Value.Check(QueueItem, item), `${r.prKey}: ${[...Value.Errors(QueueItem, item)].map((e) => e.path + ' ' + e.message).join('; ')}`).toBe(true);
    }
  });

  it('[AC-F02-2.1] carries signals whose points sum to the score, for every PR', async () => {
    for (const r of await fixture()) expect(r.factors.reduce((sum, f) => sum + f.points, 0), r.prKey).toBe(r.score);
  });

  it('never calls an AI state "clean": the states are findings, none, not run or skipped with a reason', async () => {
    const states = new Set((await fixture()).map((r) => r.ai.state));
    expect([...states].sort()).toEqual(['findings', 'none', 'not-run', 'skipped']);
    for (const r of await fixture()) {
      if (r.ai.state === 'skipped') expect(r.ai.reason.length).toBeGreaterThan(0);
      expect(JSON.stringify(r.ai).toLowerCase()).not.toContain('clean');
    }
  });

  it('AI findings add priority but never lower the risk tier: every raised PR keeps the tier its path gave', async () => {
    const raised = (await fixture()).filter((r) => r.ai.state === 'findings' && r.ai.raised);
    expect(raised.length).toBeGreaterThan(0);
    for (const r of raised) expect(r.riskFrom, r.prKey).not.toBe('');
  });

  it('is relative to the clock it is given', async () => {
    const a = (await createFixtureQueuePort(NOW).list(me)).find((r) => r.ai.state === 'findings');
    const b = (await createFixtureQueuePort(NOW + 3_600_000).list(me)).find((r) => r.ai.state === 'findings');
    expect(a?.ai.state === 'findings' && b?.ai.state === 'findings' ? (b.ai.ranAt ?? 0) - (a.ai.ranAt ?? 0) : 0).toBe(3_600_000);
  });
});

describe('ordering', () => {
  it('[AC-F02-1.1] sorts by score descending, then the longer wait, then the lower number', () => {
    const a = record({ prKey: 'a', score: 50, waitHours: 5, number: 9 });
    const b = record({ prKey: 'b', score: 50, waitHours: 9, number: 8 });
    const c = record({ prKey: 'c', score: 50, waitHours: 9, number: 3 });
    const d = record({ prKey: 'd', score: 70, waitHours: 1, number: 1 });
    expect([a, b, c, d].sort(byRank).map((r) => r.prKey)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('[AC-F02-1.1] "Waiting on me" lists exactly the PRs flagged for it, best first', async () => {
    const all = await fixture();
    const page = selectQueue(all, { view: 'mine', limit: '500' });
    expect(page.items.map((i) => i.prKey).sort()).toEqual(all.filter((r) => r.views.includes('mine')).map((r) => r.prKey).sort());
    const scores = page.items.map((i) => i.score);
    expect(scores).toEqual([...scores].sort((x, y) => y - x));
    expect(page.view).toBe('mine');
  });

  it('defaults to Waiting on me', async () => {
    expect(selectQueue(await fixture(), {}).view).toBe('mine');
  });
});

describe('views', () => {
  it('[AC-F02-3.1] lists every view, in order, and each count is the number of rows it shows', async () => {
    const all = await fixture();
    const page = selectQueue(all, { limit: '500' });
    expect(page.views.map((v) => v.id)).toEqual([...QUEUE_VIEW_IDS]);
    for (const v of page.views) expect(selectQueue(all, { view: v.id, limit: '500' }).total, v.id).toBe(v.count);
    expect(page.views.find((v) => v.id === 'all')?.count).toBe(50);
    expect(page.all).toBe(50);
  });

  it('[AC-F02-3.1] counts do not change with the filters, so the list never disagrees with the sidebar', async () => {
    const all = await fixture();
    expect(selectQueue(all, { q: 'zzz' }).views).toEqual(selectQueue(all, {}).views);
  });

  it('[AC-F02-3.2] "Past p75 wait" holds the PRs waiting longer than their threshold, with both numbers', async () => {
    const page = selectQueue(await fixture(), { view: 'stale', limit: '500' });
    expect(page.total).toBeGreaterThan(0);
    for (const i of page.items) expect(i.waitHours, i.prKey).toBeGreaterThan(i.p75Hours);
  });

  it('holds what each view says: unowned agent PRs have an agent and no human, over-budget PRs are over, sources match', async () => {
    const all = await fixture();
    for (const i of selectQueue(all, { view: 'unowned', limit: '500' }).items) expect(i.author.kind === 'agent' && i.author.directedBy === undefined).toBe(true);
    for (const i of selectQueue(all, { view: 'big', limit: '500' }).items) expect(i.size.added + i.size.deleted).toBeGreaterThan(i.size.budget);
    for (const i of selectQueue(all, { view: 'ready', limit: '500' }).items) expect([i.checks, i.openThreads, i.conflict, i.approvals.have >= i.approvals.need]).toEqual(['pass', 0, false, true]);
    for (const i of selectQueue(all, { view: 'gh', limit: '500' }).items) expect(i.source).toBe('github');
    for (const i of selectQueue(all, { view: 'agent', limit: '500' }).items) expect(i.author.kind).toBe('agent');
    for (const i of selectQueue(all, { view: 'raised', limit: '500' }).items) expect(i.ai.state === 'findings' && i.ai.raised).toBe(true);
  });
});

describe('filters and search', () => {
  it('[AC-F02-4.1] finds text in the title, repo, number, author, team or work item, every word, any case', async () => {
    const all = await fixture();
    const byTitle = selectQueue(all, { view: 'all', q: 'PRORATION mid-cycle' });
    expect(byTitle.items.map((i) => i.number)).toEqual([4821]);
    expect(selectQueue(all, { view: 'all', q: 'billing-api' }).items.every((i) => i.repo === 'Billing/billing-api')).toBe(true);
    expect(selectQueue(all, { view: 'all', q: '2290' }).items.map((i) => i.number)).toEqual([2290]);
    expect(selectQueue(all, { view: 'all', q: '#2290' }).items.map((i) => i.number)).toEqual([2290]);
    expect(selectQueue(all, { view: 'all', q: 'marcus' }).items.map((i) => i.number)).toContain(2290);
    expect(selectQueue(all, { view: 'all', q: 'AB#18233' }).items.length).toBe(2);
    expect(selectQueue(all, { view: 'all', q: 'nothing like this' }).total).toBe(0);
  });

  it('filters by source, risk and author kind, and these combine with the view', async () => {
    const all = await fixture();
    const ado = selectQueue(all, { view: 'all', source: 'ado', limit: '500' });
    expect(ado.items.every((i) => i.source === 'ado')).toBe(true);
    const highAgents = selectQueue(all, { view: 'all', risk: 'high', author: 'agent', limit: '500' });
    expect(highAgents.items.every((i) => i.risk === 'high' && i.author.kind === 'agent')).toBe(true);
    expect(highAgents.total).toBeLessThan(selectQueue(all, { view: 'all', risk: 'high', limit: '500' }).total);
  });

  it('pages, with a default and a cap', async () => {
    const all = await fixture();
    const first = selectQueue(all, { view: 'all', limit: '10' });
    expect(first.items).toHaveLength(10);
    expect(first.total).toBe(50);
    expect(selectQueue(all, { view: 'all', limit: '10', offset: '10' }).items[0]?.prKey).not.toBe(first.items[0]?.prKey);
    expect(selectQueue(all, { view: 'all', limit: '0' }).items).toHaveLength(1);
    expect(selectQueue(all, { view: 'all', limit: '100000' }).items).toHaveLength(50);
  });

  it('the item a client gets has no internal view list', async () => {
    const [first] = selectQueue(await fixture(), {}).items;
    expect(first).not.toHaveProperty('views');
  });
});

describe('GET /api/v1/queue', () => {
  async function client() {
    const app = await buildApp({ token: 't', webRoot: '/nonexistent-web-root', queue: { queue: createQueue({ port: createFixtureQueuePort(NOW) }), principal: DEV_QUEUE_PRINCIPAL } });
    const api = createApiClient({
      fetch: (async (url: string) => {
        const res = await app.inject({ url, cookies: { prdash_token: 't' } });
        return new Response(res.body, { status: res.statusCode });
      }) as typeof fetch,
    });
    return { app, api };
  }

  it('answers with the typed queue, and the client sends only what is set', async () => {
    const { app, api } = await client();
    const page: QueueResponse = await api.queue({ view: 'stale', source: 'ado' });
    expect(page.view).toBe('stale');
    expect(page.items.every((i) => i.source === 'ado' && i.waitHours > i.p75Hours)).toBe(true);
    expect((await api.queue()).view).toBe('mine');
    await app.close();
  });

  it('refuses an unknown view or filter with a 400, and is read-only', async () => {
    const { app } = await client();
    for (const url of ['/api/v1/queue?view=everything', '/api/v1/queue?risk=extreme', '/api/v1/queue?nonsense=1', '/api/v1/queue?limit=ten']) {
      const res = await app.inject({ url, cookies: { prdash_token: 't' } });
      expect(res.statusCode, url).toBe(400);
    }
    for (const method of ['POST', 'PUT', 'DELETE'] as const) expect((await app.inject({ method, url: '/api/v1/queue', cookies: { prdash_token: 't' }, payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ url: '/api/v1/queue' })).statusCode).toBe(401);
    await app.close();
  });

  it('has no queue route unless the caller composes it', async () => {
    const bare = await buildApp({ token: 't', webRoot: '/nonexistent-web-root' });
    expect((await bare.inject({ url: '/api/v1/queue', cookies: { prdash_token: 't' } })).statusCode).toBe(404);
    await bare.close();
  });
});

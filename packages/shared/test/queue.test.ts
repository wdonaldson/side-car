import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { QUEUE_VIEW_IDS, QueueAi, QueueAuthor, QueueItem, QueueQuery, QueueResponse, createApiClient, routes, type QueueViewInfo } from '../src/index.js';

// The queue contract (F02 T001): the shape the service answers `GET /api/v1/queue` with and the web reads. Fictional data only.

const item = (over: Record<string, unknown> = {}) => ({
  prKey: 'github:contoso/payments#101',
  source: 'github',
  org: 'contoso',
  repo: 'contoso/payments',
  number: 101,
  title: 'Retry the ledger write on a timeout',
  url: 'https://github.example/contoso/payments/pull/101',
  author: { kind: 'human', name: 'Riley Quinn' },
  waitHours: 5.5,
  p75Hours: 24,
  p75From: 'default',
  size: { added: 40, deleted: 12, files: 3, budget: 400 },
  risk: 'medium',
  riskFrom: 'path rule: ledger/**',
  ai: { state: 'none' },
  checks: 'pass',
  approvals: { have: 0, need: 1 },
  openThreads: 0,
  conflict: false,
  newCommits: 0,
  repliesWaiting: 0,
  score: 12,
  factors: [
    { label: 'Medium risk', points: 10 },
    { label: 'Waiting 5h', points: 2 },
  ],
  ...over,
});
const views = (): QueueViewInfo[] => QUEUE_VIEW_IDS.map((id) => ({ id, label: id, group: 'My queue' as const, hint: '', count: 0, criterionId: `view.${id}`, version: 1 }));
const response = (over: Record<string, unknown> = {}) => ({ view: 'mine', items: [item()], total: 1, views: views(), all: 1, hiddenDrafts: 0, ...over });

describe('QueueItem', () => {
  it('accepts a human PR with every optional field left out', () => {
    expect(Value.Check(QueueItem, item())).toBe(true);
  });
  it('accepts the optional fields: team, stack, work item, summary', () => {
    expect(Value.Check(QueueItem, item({ team: 'Payments', stack: { position: 2, of: 3, name: 'ledger retries' }, workItem: 'AB#42', summary: 'Retries once.' }))).toBe(true);
  });
  it('accepts an Azure DevOps PR and rejects a source that is neither platform', () => {
    expect(Value.Check(QueueItem, item({ source: 'ado' }))).toBe(true);
    expect(Value.Check(QueueItem, item({ source: 'gitlab' }))).toBe(false);
  });
  it('rejects a field it does not know, a missing field and a wrong type', () => {
    expect(Value.Check(QueueItem, item({ extra: 1 }))).toBe(false);
    const rest: Record<string, unknown> = item();
    delete rest['score'];
    expect(Value.Check(QueueItem, rest)).toBe(false);
    expect(Value.Check(QueueItem, item({ number: '101' }))).toBe(false);
    expect(Value.Check(QueueItem, item({ number: 0 }))).toBe(false);
    expect(Value.Check(QueueItem, item({ waitHours: -1 }))).toBe(false);
    expect(Value.Check(QueueItem, item({ risk: 'critical' }))).toBe(false);
  });
  it('says where the p75 came from, and only team or default', () => {
    expect(Value.Check(QueueItem, item({ p75From: 'team' }))).toBe(true);
    expect(Value.Check(QueueItem, item({ p75From: 'guess' }))).toBe(false);
  });
});

describe('the author', () => {
  it('is a human, or an agent that names the human directing it, or none', () => {
    expect(Value.Check(QueueAuthor, { kind: 'human', name: 'Riley Quinn' })).toBe(true);
    expect(Value.Check(QueueAuthor, { kind: 'agent', agent: 'build-bot', directedBy: 'Riley Quinn' })).toBe(true);
    expect(Value.Check(QueueAuthor, { kind: 'agent', agent: 'build-bot' })).toBe(true);
    expect(Value.Check(QueueAuthor, { kind: 'bot', name: 'dependabot[bot]' })).toBe(true);
    expect(Value.Check(QueueAuthor, { kind: 'unknown', name: 'Riley Quinn' })).toBe(true);
    expect(Value.Check(QueueAuthor, { kind: 'unknown' })).toBe(false);
  });
  it('rejects an agent with no name and a human with an agent field', () => {
    expect(Value.Check(QueueAuthor, { kind: 'agent', agent: '' })).toBe(false);
    expect(Value.Check(QueueAuthor, { kind: 'human', name: 'Riley Quinn', agent: 'x' })).toBe(false);
  });
});

describe('the AI state (principle II: advisory, never "clean")', () => {
  it('has four states: findings, none, not-run, skipped with a reason', () => {
    expect(Value.Check(QueueAi, { state: 'findings', high: 1, medium: 0, low: 2, raised: true })).toBe(true);
    expect(Value.Check(QueueAi, { state: 'none' })).toBe(true);
    expect(Value.Check(QueueAi, { state: 'not-run' })).toBe(true);
    expect(Value.Check(QueueAi, { state: 'skipped', reason: 'over the size budget' })).toBe(true);
  });
  it('has no "clean" state, and a skipped state must say why', () => {
    expect(Value.Check(QueueAi, { state: 'clean' })).toBe(false);
    expect(Value.Check(QueueAi, { state: 'skipped' })).toBe(false);
    expect(Value.Check(QueueAi, { state: 'skipped', reason: '' })).toBe(false);
  });
  it('counts findings as whole numbers that are not negative', () => {
    expect(Value.Check(QueueAi, { state: 'findings', high: -1, medium: 0, low: 0, raised: false })).toBe(false);
    expect(Value.Check(QueueAi, { state: 'findings', high: 1.5, medium: 0, low: 0, raised: false })).toBe(false);
  });
});

describe('QueueQuery', () => {
  it('accepts no filters, every filter, and rejects an unknown view or filter value', () => {
    expect(Value.Check(QueueQuery, {})).toBe(true);
    expect(Value.Check(QueueQuery, { view: 'ready', q: 'ledger', source: 'ado', risk: 'high', author: 'agent', limit: '25', offset: '50' })).toBe(true);
    // A view is any criterion id of kind view (a custom view has an id the code does not know); only a name that cannot be one is refused here.
    expect(Value.Check(QueueQuery, { view: 'view.custom.reviews-for-api' })).toBe(true);
    expect(Value.Check(QueueQuery, { view: 'Not A View!' })).toBe(false);
    expect(Value.Check(QueueQuery, { view: '' })).toBe(false);
    expect(Value.Check(QueueQuery, { risk: 'urgent' })).toBe(false);
    expect(Value.Check(QueueQuery, { author: 'robot' })).toBe(false);
    expect(Value.Check(QueueQuery, { limit: 'many' })).toBe(false);
    expect(Value.Check(QueueQuery, { q: '' })).toBe(false);
    expect(Value.Check(QueueQuery, { sort: 'age' })).toBe(false);
  });
  it('lists the views the left column shows, each once, with "all" last', () => {
    expect(new Set(QUEUE_VIEW_IDS).size).toBe(QUEUE_VIEW_IDS.length);
    expect(QUEUE_VIEW_IDS.at(-1)).toBe('all');
    expect(QUEUE_VIEW_IDS[0]).toBe('mine');
  });
});

describe('QueueResponse', () => {
  it('accepts a page with every view and its count', () => {
    expect(Value.Check(QueueResponse, response())).toBe(true);
  });
  it('accepts an empty queue: nothing connected or nothing waiting', () => {
    expect(Value.Check(QueueResponse, response({ items: [], total: 0, all: 0 }))).toBe(true);
  });
  it('rejects a negative count and an item that does not match', () => {
    expect(Value.Check(QueueResponse, response({ total: -1 }))).toBe(false);
    expect(Value.Check(QueueResponse, response({ items: [item({ ai: { state: 'clean' } })] }))).toBe(false);
  });
});

describe('GET /api/v1/queue and the client', () => {
  it('is a read: a GET with a query and no body', () => {
    expect(routes.queue).toMatchObject({ method: 'GET', path: '/api/v1/queue' });
    expect(routes.queue.body).toBeUndefined();
  });

  const fake = (json: unknown, status = 200) => {
    const calls: { url: string; method: string | undefined }[] = [];
    const fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method });
      return new Response(JSON.stringify(json), { status });
    }) as unknown as typeof globalThis.fetch;
    return { client: createApiClient({ fetch }), calls };
  };

  it('sends the filters in the query string, leaving out the ones not set', async () => {
    const { client, calls } = fake(response());
    const got = await client.queue({ view: 'ready', q: 'ledger', risk: 'high' });
    expect(got.items).toHaveLength(1);
    expect(calls).toEqual([{ url: '/api/v1/queue?view=ready&q=ledger&risk=high', method: 'GET' }]);
  });
  it('asks for the default view with no query at all', async () => {
    const { client, calls } = fake(response());
    await client.queue();
    expect(calls[0]?.url).toBe('/api/v1/queue');
  });
  it('refuses a reply that does not match the schema', async () => {
    const { client } = fake(response({ items: [item({ ai: { state: 'clean' } })] }));
    await expect(client.queue()).rejects.toMatchObject({ code: 'bad-response' });
  });
  it('raises the service\'s error with its status', async () => {
    const { client } = fake({ error: 'invalid-query', detail: 'view: not a view' }, 400);
    await expect(client.queue({ view: 'mine' })).rejects.toMatchObject({ status: 400, code: 'invalid-query' });
  });
});

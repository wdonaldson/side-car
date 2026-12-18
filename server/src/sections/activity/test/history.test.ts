import type { Clock, Ids, Principal, Ulid } from '@prdash/contracts';
import { createApiClient } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../../app.js';
import { createMemoryActivityStore } from '../adapters/memory-store.js';
import { createActivity } from '../domain/activity.js';
import { createMemoryClosedPrStore } from '../history/adapters/memory-closed-pr-store.js';
import { CLOSED_PR_COLUMNS, CLOSED_PR_SCHEMA, type ClosedPrRow } from '../history/domain/closed-pr.js';
import { createDevHistory, DEV_PRINCIPAL } from '../history/dev-fixture.js';
import { createHistory, noLocalInteractions, outcomeOf, postKind, type LocalInteraction } from '../history/domain/history.js';

// History (F02 US7). The F02 spec is not pulled, so the ACs are named in the titles, not as @AC tags.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const other: Principal = { id: 'other' as Ulid, kind: 'local' };
const emptySnapshot = { comments: [], votes: [], ai: { state: 'not-run' as const }, findings: [] };

function row(over: Partial<ClosedPrRow> & Pick<ClosedPrRow, 'prKey'>): ClosedPrRow {
  return {
    ownerId: me.id, platform: 'github', repo: 'contoso/web-app', number: 1, title: 'A title', author: 'Sofia Alvarez', finalState: 'merged', closedAt: NOW - DAY, url: 'https://example.test/pr/1',
    fetchedAt: NOW - DAY, snapshot: emptySnapshot, ...over,
  };
}

function setup(retentionDays?: number) {
  const t = { now: NOW };
  const clock: Clock = { now: () => t.now, localDay: (at = t.now) => new Date(at).toISOString().slice(0, 10) };
  let n = 0;
  const ids: Ids = { ulid: () => `ID${String(++n).padStart(4, '0')}` as Ulid };
  const activity = createActivity({ store: createMemoryActivityStore(), clock, ids });
  const closed = createMemoryClosedPrStore();
  const localRows: Record<string, LocalInteraction[]> = {};
  const history = createHistory({
    closed,
    activity: activity.query,
    local: { list: (_o, k) => Promise.resolve(localRows[k] ?? []) },
    clock,
    ...(retentionDays === undefined ? {} : { retentionDays }),
  });
  const post = async (who: Principal, prKey: string, actionKind: string, key?: string, at = NOW - 2 * DAY) => {
    t.now = at;
    const entry = await activity.recorder.record(who, { kind: 'post', actionId: `a${n}`, actionKind, surface: 'review-header', ...(key === undefined ? {} : { key }), result: 'succeeded' }, prKey);
    t.now = NOW;
    return entry;
  };
  return { history, closed, activity, post, localRows, t };
}

describe('AC-F02-7.1: only PRs the user interacted with through the app', () => {
  it('lists a closed PR the user commented on, and never one the user did nothing on', async () => {
    const { history, closed, post } = setup();
    await closed.put(row({ prKey: 'gh:a#1', number: 1 }));
    await closed.put(row({ prKey: 'gh:a#2', number: 2, title: 'Never touched' }));
    await post(me, 'gh:a#1', 'comment');
    const page = await history.list(me, {});
    expect(page.entries.map((e) => e.prKey)).toEqual(['gh:a#1']);
    expect(page.all).toBe(1);
    expect(await history.detail(me, 'gh:a#2')).toBeUndefined();
  });

  it('counts posts, a finished AI run and local review state as interactions; a failed post or a queued run is not one', async () => {
    const { history, closed, post, activity, localRows, t } = setup();
    await closed.put(row({ prKey: 'gh:a#1' }));
    await post(me, 'gh:a#1', 'vote', 'approve');
    await post(me, 'gh:a#1', 'comment');
    await post(me, 'gh:a#1', 'comment');
    t.now = NOW - DAY;
    await activity.recorder.record(me, { kind: 'post', actionId: 'x', actionKind: 'merge', surface: 'review-header', result: 'failed' }, 'gh:a#1');
    await activity.recordRun(me, { runId: 'r1', phase: 'queued', trigger: {}, engine: 'mock' }, 'gh:a#1');
    await activity.recordRun(me, { runId: 'r1', phase: 'finished', trigger: {}, engine: 'mock' }, 'gh:a#1');
    localRows['gh:a#1'] = [
      { kind: 'viewed-file', at: NOW - 3 * DAY },
      { kind: 'viewed-file', at: NOW - 3 * DAY + 1 },
      { kind: 'snoozed', at: NOW - 4 * DAY },
    ];
    const [entry] = (await history.list(me, {})).entries;
    expect(entry?.interactions.map((i) => i.summary).sort()).toEqual(['Approved', 'Commented 2 times', 'Ran an AI review', 'Snoozed it', 'Viewed 2 files'].sort());
    expect(entry?.interactions.some((i) => i.kind === 'merged')).toBe(false);
  });

  it('names what a post was, by its action and key', () => {
    expect(postKind('vote', 'approve')).toBe('approved');
    expect(postKind('vote', 'request-changes')).toBe('requested-changes');
    expect(postKind('vote')).toBe('voted');
    expect(postKind('merge')).toBe('merged');
    expect(postKind('auto-merge')).toBe('merged');
    expect(postKind('close')).toBe('closed');
    expect(postKind('reply')).toBe('replied');
    expect(postKind('assign')).toBe('assigned');
    expect(postKind('rerun-checks')).toBe('acted');
  });

  it('keeps each user to their own PRs and interactions', async () => {
    const { history, closed, post } = setup();
    await closed.put(row({ prKey: 'gh:a#1' }));
    await closed.put(row({ prKey: 'gh:a#1', ownerId: other.id, title: 'Theirs' }));
    await post(me, 'gh:a#1', 'comment');
    expect((await history.list(other, {})).entries).toEqual([]);
    expect((await history.list(me, {})).entries.map((e) => e.title)).toEqual(['A title']);
    expect(await history.detail(other, 'gh:a#1')).toBeUndefined();
  });
});

describe('AC-F02-7.2: newest first, filters, title search, read-only detail', () => {
  async function filled() {
    const s = setup();
    const pr = (key: string, over: Partial<ClosedPrRow>) => s.closed.put(row({ prKey: key, ...over }));
    await pr('gh:1', { number: 1, title: 'Add saved filters to the queue', closedAt: NOW - 1 * DAY, finalState: 'merged' });
    await pr('gh:2', { number: 2, title: 'Fix currency rounding in refunds', repo: 'contoso/billing-api', closedAt: NOW - 3 * DAY, finalState: 'closed' });
    await pr('ado:3', { number: 3, platform: 'ado', repo: 'contoso-ops/data-platform', title: 'Bump the logging library', closedAt: NOW - 2 * DAY, finalState: 'completed' });
    await pr('ado:4', { number: 4, platform: 'ado', repo: 'contoso-ops/data-platform', title: 'Cache the flag lookup', closedAt: NOW - 40 * DAY, finalState: 'abandoned' });
    for (const k of ['gh:1', 'gh:2', 'ado:3', 'ado:4']) await s.post(me, k, 'comment');
    return s;
  }

  it('lists newest closed first, with the total, the repos and how many there are in all', async () => {
    const { history } = await filled();
    const page = await history.list(me, {});
    expect(page.entries.map((e) => e.prKey)).toEqual(['gh:1', 'ado:3', 'gh:2', 'ado:4']);
    expect(page.total).toBe(4);
    expect(page.all).toBe(4);
    expect(page.repos).toEqual(['contoso-ops/data-platform', 'contoso/billing-api', 'contoso/web-app']);
  });

  it('filters by outcome: merged includes completed, closed includes abandoned', async () => {
    const { history } = await filled();
    expect((await history.list(me, { outcome: 'merged' })).entries.map((e) => e.prKey)).toEqual(['gh:1', 'ado:3']);
    expect((await history.list(me, { outcome: 'closed' })).entries.map((e) => e.prKey)).toEqual(['gh:2', 'ado:4']);
    expect(outcomeOf('completed')).toBe('merged');
    expect(outcomeOf('abandoned')).toBe('closed');
  });

  it('filters by source, repo and date, and these combine', async () => {
    const { history } = await filled();
    expect((await history.list(me, { source: 'ado' })).entries.map((e) => e.prKey)).toEqual(['ado:3', 'ado:4']);
    expect((await history.list(me, { repo: 'contoso/billing-api' })).entries.map((e) => e.prKey)).toEqual(['gh:2']);
    expect((await history.list(me, { since: NOW - 7 * DAY })).entries.map((e) => e.prKey)).toEqual(['gh:1', 'ado:3', 'gh:2']);
    expect((await history.list(me, { until: NOW - 2 * DAY })).entries.map((e) => e.prKey)).toEqual(['gh:2', 'ado:4']);
    expect((await history.list(me, { source: 'ado', outcome: 'merged', since: NOW - 7 * DAY })).entries.map((e) => e.prKey)).toEqual(['ado:3']);
  });

  it('keeps the repo choices and the grand total when a filter matches nothing, so the screen can tell "no match" from "empty"', async () => {
    const { history } = await filled();
    const page = await history.list(me, { q: 'zzz' });
    expect(page.entries).toEqual([]);
    expect(page.total).toBe(0);
    expect(page.all).toBe(4);
    expect(page.repos).toHaveLength(3);
    expect((await history.list(me, { repo: 'contoso/billing-api' })).repos).toHaveLength(3);
  });

  it('searches the title: every word, any case, anywhere', async () => {
    const { history } = await filled();
    expect((await history.list(me, { q: 'ROUNDING refunds' })).entries.map((e) => e.prKey)).toEqual(['gh:2']);
    expect((await history.list(me, { q: 'the' })).entries.map((e) => e.prKey)).toEqual(['gh:1', 'ado:3', 'ado:4']);
    expect((await history.list(me, { q: '  ' })).total).toBe(4);
  });

  it('pages, with a sane default and a cap', async () => {
    const { history } = await filled();
    const first = await history.list(me, { limit: 2 });
    expect(first.entries.map((e) => e.prKey)).toEqual(['gh:1', 'ado:3']);
    expect(first.total).toBe(4);
    expect((await history.list(me, { limit: 2, offset: 2 })).entries.map((e) => e.prKey)).toEqual(['gh:2', 'ado:4']);
    expect((await history.list(me, { limit: 0 })).entries).toHaveLength(1);
    expect((await history.list(me, { limit: 100000 })).entries).toHaveLength(4);
  });

  it('opens a PR read-only with the comments, votes and AI findings as they were, and the AI state always set', async () => {
    const { history, closed, post } = setup();
    await closed.put(
      row({
        prKey: 'gh:1',
        snapshot: {
          comments: [{ id: 'c1', at: NOW - 2 * DAY, path: 'a.ts', line: 3, body: 'Why not trim here?' }],
          votes: [{ at: NOW - 2 * DAY, vote: 'approved' }],
          ai: { state: 'findings' },
          findings: [{ id: 'f1', severity: 'high', title: 'Unbounded loop', detail: 'It never ends.', path: 'a.ts', line: 3 }],
        },
      }),
    );
    await closed.put(row({ prKey: 'gh:2', snapshot: { ...emptySnapshot, ai: { state: 'skipped', reason: 'Over the size limit' } } }));
    await post(me, 'gh:1', 'comment');
    await post(me, 'gh:2', 'comment');
    const d = await history.detail(me, 'gh:1');
    expect(d?.comments).toEqual([{ id: 'c1', at: NOW - 2 * DAY, path: 'a.ts', line: 3, body: 'Why not trim here?' }]);
    expect(d?.votes).toEqual([{ at: NOW - 2 * DAY, vote: 'approved' }]);
    expect(d?.ai).toEqual({ state: 'findings' });
    expect(d?.findings[0]?.title).toBe('Unbounded loop');
    expect((await history.detail(me, 'gh:2'))?.ai).toEqual({ state: 'skipped', reason: 'Over the size limit' });
  });
});

describe('AC-F02-7.3: reopened PRs return to the queue, retention, no polling', () => {
  it('drops a reopened PR from History', async () => {
    const { history, closed, post } = setup();
    await closed.put(row({ prKey: 'gh:1' }));
    await post(me, 'gh:1', 'comment');
    expect((await history.list(me, {})).total).toBe(1);
    expect(await closed.remove(me.id, 'gh:1')).toBe(true);
    expect((await history.list(me, {})).total).toBe(0);
    expect(await closed.remove(me.id, 'gh:1')).toBe(false);
  });

  it('hides entries past retention (default 180 days) at once, and prunes them for good', async () => {
    const { history, closed, post } = setup();
    await closed.put(row({ prKey: 'gh:old', closedAt: NOW - 181 * DAY }));
    await closed.put(row({ prKey: 'gh:new', closedAt: NOW - 179 * DAY }));
    await post(me, 'gh:old', 'comment');
    await post(me, 'gh:new', 'comment');
    expect((await history.list(me, {})).entries.map((e) => e.prKey)).toEqual(['gh:new']);
    expect(await history.detail(me, 'gh:old')).toBeUndefined();
    expect(await history.prune(me)).toBe(1);
    expect(await closed.get(me.id, 'gh:old')).toBeUndefined();
  });

  it('takes the retention as a setting', async () => {
    const { history, closed, post } = setup(30);
    await closed.put(row({ prKey: 'gh:1', closedAt: NOW - 31 * DAY }));
    await post(me, 'gh:1', 'comment');
    expect((await history.list(me, {})).total).toBe(0);
  });

  it('reads only stores: it has no platform to poll, and listing changes nothing', async () => {
    const { history, closed, post } = setup();
    await closed.put(row({ prKey: 'gh:1' }));
    await post(me, 'gh:1', 'comment');
    const before = JSON.stringify(await closed.list(me.id));
    await history.list(me, {});
    await history.detail(me, 'gh:1');
    expect(JSON.stringify(await closed.list(me.id))).toBe(before);
  });
});

describe('the closed-PR store (in memory) and its table', () => {
  it('puts, replaces, gets and lists copies', async () => {
    const store = createMemoryClosedPrStore();
    const r = row({ prKey: 'gh:1' });
    await store.put(r);
    await store.put({ ...r, title: 'Renamed' });
    r.title = 'mutated after put';
    expect((await store.get(me.id, 'gh:1'))?.title).toBe('Renamed');
    const listed = await store.list(me.id);
    expect(listed).toHaveLength(1);
    (listed[0] as ClosedPrRow).title = 'mutated after list';
    expect((await store.get(me.id, 'gh:1'))?.title).toBe('Renamed');
    expect(await store.get(other.id, 'gh:1')).toBeUndefined();
  });

  it('prunes by close date and only this owner', async () => {
    const store = createMemoryClosedPrStore();
    await store.put(row({ prKey: 'a', closedAt: 10 }));
    await store.put(row({ prKey: 'b', closedAt: 100 }));
    await store.put(row({ prKey: 'a', ownerId: other.id, closedAt: 10 }));
    expect(await store.prune(me.id, 50)).toBe(1);
    expect((await store.list(me.id)).map((r) => r.prKey)).toEqual(['b']);
    expect(await store.list(other.id)).toHaveLength(1);
  });

  it('has one column per field of a row, in order, in the table definition', () => {
    const camel = (s: string) => s.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());
    const fields = Object.keys(row({ prKey: 'x' }));
    expect([...CLOSED_PR_COLUMNS.map(camel)].sort()).toEqual([...fields].sort());
    for (const c of CLOSED_PR_COLUMNS) expect(CLOSED_PR_SCHEMA).toContain(c);
    expect(CLOSED_PR_SCHEMA).toContain('PRIMARY KEY (owner_id, pr_key)');
  });
});

describe('the routes (read-only, typed, filtered by query)', () => {
  async function client() {
    const { history, principal } = await createDevHistory(NOW);
    const app = await buildApp({ token: 't', webRoot: '/nonexistent-web-root', history: { history, principal } });
    const api = createApiClient({
      fetch: (async (url: string, init?: RequestInit) => {
        const res = await app.inject({ method: (init?.method ?? 'GET') as 'GET', url, cookies: { prdash_token_80: 't' } });
        return new Response(res.body, { status: res.statusCode });
      }) as typeof fetch,
    });
    return { app, api };
  }

  it('answers with the fixture: newest first, nothing past retention, nothing untouched (AC-F02-7.1, 7.2)', async () => {
    const { app, api } = await client();
    const page = await api.history();
    expect(page.all).toBe(10);
    expect(page.entries[0]?.closedAt).toBeGreaterThan(page.entries[1]?.closedAt ?? Infinity);
    expect(page.entries.map((e) => e.title)).not.toContain('A PR the user never opened in the app');
    expect(page.entries.map((e) => e.title)).not.toContain('Add a health check route');
    expect(new Set(page.entries.map((e) => e.source))).toEqual(new Set(['github', 'ado']));
    await app.close();
  });

  it('filters through the query string, and the client sends only what is set', async () => {
    const { app, api } = await client();
    expect((await api.history({ outcome: 'closed', source: 'ado' })).entries.map((e) => e.finalState).sort()).toEqual(['abandoned', 'abandoned']);
    expect((await api.history({ q: 'logging library' })).entries).toHaveLength(1);
    expect((await api.history({ since: String(NOW - 7 * DAY) })).total).toBe(5);
    expect((await api.history({ repo: 'contoso/web-app' })).entries.every((e) => e.repo === 'contoso/web-app')).toBe(true);
    await app.close();
  });

  it('refuses an unknown or malformed filter with a 400', async () => {
    const { app } = await client();
    for (const url of ['/api/v1/history?outcome=open', '/api/v1/history?nonsense=1', '/api/v1/history?since=yesterday', '/api/v1/history/entry']) {
      const res = await app.inject({ url, cookies: { prdash_token_80: 't' } });
      expect(res.statusCode, url).toBe(400);
      expect(res.json()).toMatchObject({ error: 'bad-request' });
    }
    await app.close();
  });

  it('opens one PR read-only, and answers 404 for one that is not in History', async () => {
    const { app, api } = await client();
    const first = (await api.history()).entries.find((e) => e.number === 96);
    const detail = await api.historyEntry({ pr: first?.prKey ?? '' });
    expect(detail.entry.title).toBe('Add saved filters to the queue view');
    expect(detail.comments).toHaveLength(2);
    expect(detail.ai.state).toBe('findings');
    expect(detail.findings.length).toBeGreaterThan(0);
    await expect(api.historyEntry({ pr: 'gh:github.com/contoso/web-app#99' })).rejects.toMatchObject({ status: 404, code: 'not-in-history' });
    await app.close();
  });

  it('has no History routes unless the caller composes them, and no write route at all', async () => {
    const bare = await buildApp({ token: 't', webRoot: '/nonexistent-web-root' });
    expect((await bare.inject({ url: '/api/v1/history', cookies: { prdash_token_80: 't' } })).statusCode).toBe(404);
    await bare.close();
    const { app } = await client();
    for (const method of ['POST', 'PUT', 'DELETE'] as const) {
      expect((await app.inject({ method, url: '/api/v1/history', cookies: { prdash_token_80: 't' }, payload: {} })).statusCode).toBe(404);
    }
    await app.close();
  });

  it('is for the signed-in launch only', async () => {
    const { app } = await client();
    expect((await app.inject({ url: '/api/v1/history' })).statusCode).toBe(401);
    expect(DEV_PRINCIPAL.kind).toBe('local');
    await app.close();
  });
});

describe('noLocalInteractions', () => {
  it('has none', async () => {
    expect(await noLocalInteractions.list('me', 'k')).toEqual([]);
  });
});

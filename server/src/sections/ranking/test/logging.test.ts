import type { PrKey, Principal, Ulid } from '@prdash/contracts';
import { createLoggerFactory, memoryDestination } from '@prdash/core';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../../app.js';
import { DEV_QUEUE_PRINCIPAL, catchUpSearchIndex, createFixtureQueuePort, queueHandlers } from '../index.js';
import { createQueue } from './views-support.js';

// Constitution XI (F02 T042): `ranking` logs under `prdash:ranking:<component>`, with the request's correlation id, and nothing
// the user typed or any PR text reaches the log. Read over the fixture queue; the search index over fakes.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const TOKEN_LOOKING = 'ghp_0123456789abcdefghijklmnopqrstuvwxyz';

function logged() {
  const destination = memoryDestination();
  return { destination, logs: createLoggerFactory({ destination, level: 'debug' }) };
}

async function read(url: string, deps: { logs?: ReturnType<typeof createLoggerFactory> }) {
  const port = createFixtureQueuePort();
  const rows = (await port.list(me)).map((r, i) => (i === 0 ? { ...r, title: `Rotate ${TOKEN_LOOKING} in CI` } : r));
  const app = await buildApp({ token: 't', webRoot: '/nonexistent-web-root', queue: { queue: createQueue({ port: { list: async () => rows } }), principal: DEV_QUEUE_PRINCIPAL, ...deps } });
  const res = await app.inject({ url, cookies: { prdash_token_80: 't' } });
  await app.close();
  return res;
}

describe('@AC-F02-4.1 the queue read logs under prdash:ranking:queue', () => {
  it('says which view, how many filters, how many rows and how long, with a request id', async () => {
    const { destination, logs } = logged();
    const res = await read('/api/v1/queue?view=all&source=ado&limit=5', { logs });
    expect(res.statusCode).toBe(200);
    const lines = destination.entries().filter((e) => e['ns'] === 'prdash:ranking:queue');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ evt: 'queue.read', data: { view: 'all', filters: 1, searched: false, rows: 5 } });
    expect(typeof (lines[0]?.['data'] as { ms: number }).ms).toBe('number');
    expect(typeof lines[0]?.['reqId']).toBe('string');
  });

  it('never logs the search text, a PR title or a token-shaped value, even when the title holds one', async () => {
    const { destination, logs } = logged();
    const res = await read(`/api/v1/queue?view=all&q=${encodeURIComponent(`Rotate ${TOKEN_LOOKING}`)}`, { logs });
    expect(res.statusCode).toBe(200);
    const text = destination.text();
    expect(text).toContain('queue.read');
    expect(text).toContain('"searched":true');
    expect(text).not.toContain(TOKEN_LOOKING);
    expect(text).not.toContain('Rotate');
  });

  it('logs nothing, and answers the same, when no logger is given', async () => {
    const res = await read('/api/v1/queue?view=all&limit=2', {});
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).items).toHaveLength(2);
    expect(queueHandlers({ queue: createQueue({ port: { list: async () => [] } }), principal: me })).toHaveLength(1);
  });
});

describe('@AC-F02-4.1 the search index logs under prdash:ranking:search-index', () => {
  const key = (n: number): PrKey => `gh:github.com/acme/api#${n}` as PrKey;
  const ev = (seq: number, prKey: PrKey) => ({ seq, id: `E${seq}` as never, sourceId: 'gh:github.com', eventKey: `k${seq}`, kind: 'pr.updated' as const, prKey, ingestedAt: 0, backfill: false, payload: {} });

  it('says it rebuilt on its first run and how many events it caught up on after, and names no PR', async () => {
    const { destination, logs } = logged();
    const events = [ev(1, key(1))];
    const cursors = new Map<string, number>();
    const log = {
      readAfter: (seq: number, limit: number) => Promise.resolve(events.filter((e) => e.seq > seq).slice(0, limit)),
      lastSeq: () => Promise.resolve(events.at(-1)?.seq ?? 0),
      cursor: (c: string) => Promise.resolve(cursors.get(c) ?? 0),
      advance: (c: string, seq: number) => (cursors.set(c, seq), Promise.resolve()),
    };
    const index = { search: () => Promise.resolve([]), refresh: () => Promise.resolve(), rebuild: () => Promise.resolve(1) };
    await catchUpSearchIndex({ log, index, logs });
    events.push(ev(2, key(2)));
    await catchUpSearchIndex({ log, index, logs });
    const lines = destination.entries().filter((e) => e['ns'] === 'prdash:ranking:search-index');
    expect(lines.map((l) => l['evt'])).toEqual(['search-index.rebuilt', 'search-index.refreshed', 'search-index.caught-up']);
    expect(destination.text()).not.toContain('acme/api');
  });
});

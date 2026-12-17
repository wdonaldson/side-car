import type { ChangeEvent, PrKey, SearchIndex } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { catchUpSearchIndex, createSearchIndexConsumer, SEARCH_CONSUMER, type SearchEventLog } from '../domain/search-index.js';

// F02 T016 (AC-F02-4.1): the change-event consumer that keeps the search index current, over fakes (the SQLite index and
// its escaping are tested in `storage`).

const key = (n: number): PrKey => `gh:github.com/acme/api#${n}` as PrKey;
const ev = (seq: number, kind: ChangeEvent['kind'], prKey?: PrKey): ChangeEvent => ({
  seq, id: `E${seq}` as never, sourceId: 'gh:github.com', eventKey: `k${seq}`, kind, ...(prKey === undefined ? {} : { prKey }), ingestedAt: 0, backfill: false, payload: {},
});

function fakeIndex(fail = false) {
  const refreshed: PrKey[][] = [];
  const calls = { rebuilds: 0 };
  const index: SearchIndex = {
    search: () => Promise.resolve([]),
    refresh: (k) => (fail ? Promise.reject(new Error('disk full')) : (refreshed.push([...k]), Promise.resolve())),
    rebuild: () => (calls.rebuilds++, Promise.resolve(0)),
  };
  return { index, refreshed, calls };
}

function fakeLog(events: ChangeEvent[]): SearchEventLog & { cursors: Map<string, number>; events: ChangeEvent[] } {
  const cursors = new Map<string, number>();
  return {
    cursors, events,
    readAfter: (seq, limit) => Promise.resolve(events.filter((e) => e.seq > seq).slice(0, limit)),
    lastSeq: () => Promise.resolve(events.at(-1)?.seq ?? 0),
    cursor: (c) => Promise.resolve(cursors.get(c) ?? 0),
    advance: (c, seq) => (cursors.set(c, Math.max(cursors.get(c) ?? 0, seq)), Promise.resolve()),
  };
}

describe('[AC-F02-4.1] the change-event consumer', () => {
  it('refreshes each PR the events touch, once, and does nothing on a replay', async () => {
    const { index, refreshed } = fakeIndex();
    const consumer = createSearchIndexConsumer(index);
    expect(consumer.name).toBe(SEARCH_CONSUMER);
    expect(consumer.kinds).toContain('comment.added');
    expect(consumer.kinds).toContain('pr.closed');
    expect(consumer.kinds).not.toContain('check.changed');
    await consumer.handle([ev(1, 'pr.updated', key(1)), ev(2, 'comment.added', key(1)), ev(3, 'pr.updated', key(2)), ev(4, 'pr.updated')], { dryRun: false });
    expect(refreshed).toEqual([[key(1), key(2)]]);
    await consumer.handle([ev(5, 'pr.updated', key(1))], { dryRun: true });
    expect(refreshed).toHaveLength(1);
  });
});

describe('[AC-F02-4.1] catching up', () => {
  it('on its first run builds the index from the cache and starts at the end of the log; after that it follows the log', async () => {
    const log = fakeLog([ev(1, 'pr.updated', key(1))]);
    const { index, refreshed, calls } = fakeIndex();
    expect(await catchUpSearchIndex({ log, index })).toBe(0);
    expect(calls.rebuilds).toBe(1);
    expect(log.cursors.get(SEARCH_CONSUMER)).toBe(1);
    expect(refreshed).toEqual([]);

    log.events.push(ev(2, 'pr.updated', key(2)), ev(3, 'check.changed', key(1))); // 3 is not text: skipped, but the cursor passes it
    expect(await catchUpSearchIndex({ log, index, batch: 1 })).toBe(2);
    expect(refreshed).toEqual([[key(2)]]);
    expect(log.cursors.get(SEARCH_CONSUMER)).toBe(3);
    expect(await catchUpSearchIndex({ log, index })).toBe(0);
    expect(calls.rebuilds).toBe(1);
  });

  it('does not move the cursor past a batch that failed, so the batch is repeated', async () => {
    const log = fakeLog([ev(1, 'pr.updated', key(1))]);
    await catchUpSearchIndex({ log, index: fakeIndex().index });
    log.events.push(ev(2, 'pr.updated', key(1)));
    await expect(catchUpSearchIndex({ log, index: fakeIndex(true).index })).rejects.toThrow('disk full');
    expect(log.cursors.get(SEARCH_CONSUMER)).toBe(1);
    const ok = fakeIndex();
    expect(await catchUpSearchIndex({ log, index: ok.index })).toBe(1);
    expect(ok.refreshed).toEqual([[key(1)]]);
    expect(log.cursors.get(SEARCH_CONSUMER)).toBe(2);
  });
});

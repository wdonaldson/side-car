import { describe, expect, it } from 'vitest';
import { openMemoryStorage, createSqliteActivityStore } from '../../storage/index.js';
import { createMemoryActivityStore } from '../adapters/memory-store.js';
import { POST_RETENTION_DAYS, pruneActivity, retentionCutoffs } from '../domain/retention.js';
import { row } from './store-suite.js';

// AC-F13-4.4 (F13 is not pulled yet, so no tag): when entries pass their age they are pruned, except posts, which are kept for a year. The age is
// the retention setting (30, 90, 180 or 365 days).

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 16, 10, 0, 0);

describe('the cutoffs', () => {
  it('cut entries at the retention age and posts at a year', () => {
    expect(retentionCutoffs(NOW, 90)).toEqual({ before: NOW - 90 * DAY, postsBefore: NOW - 365 * DAY });
    expect(retentionCutoffs(NOW, 30)).toEqual({ before: NOW - 30 * DAY, postsBefore: NOW - 365 * DAY });
    expect(POST_RETENTION_DAYS).toBe(365);
  });

  it('never keep a post for less than the other entries', () => {
    expect(retentionCutoffs(NOW, 730)).toEqual({ before: NOW - 730 * DAY, postsBefore: NOW - 730 * DAY });
  });

  it('refuse an age that is not a positive whole number of days', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => retentionCutoffs(NOW, bad)).toThrow(/whole number of days/);
  });
});

describe('pruning', () => {
  for (const [label, make] of [['in memory', () => createMemoryActivityStore()], ['SQLite', () => createSqliteActivityStore(openMemoryStorage())]] as const) {
    it(`removes what is past its age and keeps posts for a year (${label})`, async () => {
      const store = make();
      await store.append(row({ id: 'sync-100d', kind: 'sync', at: NOW - 100 * DAY }));
      await store.append(row({ id: 'sync-80d', kind: 'sync', at: NOW - 80 * DAY }));
      await store.append(row({ id: 'post-200d', kind: 'post', at: NOW - 200 * DAY }));
      await store.append(row({ id: 'post-400d', kind: 'post', at: NOW - 400 * DAY }));
      const removed = await pruneActivity({ store, ownerId: 'me', now: () => NOW, retentionDays: () => Promise.resolve(90) });
      expect(removed).toBe(2);
      expect((await store.query({ ownerId: 'me', limit: 10 })).map((r) => r.id).sort()).toEqual(['post-200d', 'sync-80d']);
    });
  }

  it('reads the retention setting each time, so a change applies at the next run', async () => {
    const store = createMemoryActivityStore();
    await store.append(row({ id: 'a', at: NOW - 40 * DAY }));
    let days = 90;
    const deps = { store, ownerId: 'me', now: () => NOW, retentionDays: () => Promise.resolve(days) };
    expect(await pruneActivity(deps)).toBe(0);
    days = 30;
    expect(await pruneActivity(deps)).toBe(1);
  });
});

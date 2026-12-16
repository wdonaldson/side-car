import { describe, expect, it } from 'vitest';
import type { ActivityRow, ActivityStore } from '../domain/store.js';

/**
 * The behaviour every Activity store must have (ADR-0017): append-only, newest first, filtered and owner-scoped, and the
 * one deletion there is, retention (AC-F13-4.4). Run it over each adapter from a `*.test.ts` file; it is not a test itself.
 */
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 16, 10, 0, 0);

export const row = (over: Partial<ActivityRow> & { id: string }): ActivityRow => ({
  ownerId: 'me', kind: 'sync', at: T0, subject: null, summary: 'Synced', why: null, actionId: null, runId: null, costMicros: null, durationMs: null,
  correlation: '{}', data: '{"kind":"sync"}', ...over,
});

export function activityStoreSuite(label: string, make: () => ActivityStore): void {
  describe(`the Activity store: ${label}`, () => {
    it('stores a row whole and reads it back, nulls and JSON text included', async () => {
      const store = make();
      const r = row({ id: 'a1', kind: 'post', subject: 'gh:github.com/acme/api#7', why: 'click act-1', actionId: 'act-1', runId: 'run-1', costMicros: 42_000, durationMs: 1_500, correlation: '{"runId":"run-1"}', data: '{"kind":"post","result":"succeeded"}' });
      await store.append(r);
      expect(await store.query({ ownerId: 'me', limit: 10 })).toEqual([r]);
    });

    it('refuses a second row with the same id, and keeps the first', async () => {
      const store = make();
      await store.append(row({ id: 'a1', summary: 'first' }));
      await expect(store.append(row({ id: 'a1', summary: 'second' }))).rejects.toThrow(/a1/);
      expect((await store.query({ ownerId: 'me', limit: 10 })).map((r) => r.summary)).toEqual(['first']);
    });

    it('lists newest first, and the later insert first among equal times', async () => {
      const store = make();
      await store.append(row({ id: 'a1', at: T0 }));
      await store.append(row({ id: 'a2', at: T0 + 5 }));
      await store.append(row({ id: 'a3', at: T0 }));
      expect((await store.query({ ownerId: 'me', limit: 10 })).map((r) => r.id)).toEqual(['a2', 'a3', 'a1']);
    });

    it('limits, and a limit of zero returns nothing', async () => {
      const store = make();
      for (const [i, id] of ['a1', 'a2', 'a3'].entries()) await store.append(row({ id, at: T0 + i }));
      expect((await store.query({ ownerId: 'me', limit: 2 })).map((r) => r.id)).toEqual(['a3', 'a2']);
      expect(await store.query({ ownerId: 'me', limit: 0 })).toEqual([]);
    });

    it('filters by kind, subject and the half-open time range [from, to)', async () => {
      const store = make();
      await store.append(row({ id: 'a1', kind: 'sync', at: T0, subject: 'gh:github.com' }));
      await store.append(row({ id: 'a2', kind: 'agent-run', at: T0 + 10, subject: 'gh:github.com/acme/api#7' }));
      await store.append(row({ id: 'a3', kind: 'post', at: T0 + 20, subject: 'gh:github.com/acme/api#7' }));
      const ids = async (f: Partial<Parameters<ActivityStore['query']>[0]>): Promise<string[]> => (await store.query({ ownerId: 'me', limit: 10, ...f })).map((r) => r.id);
      expect(await ids({ kinds: ['agent-run', 'post'] })).toEqual(['a3', 'a2']);
      expect(await ids({ kinds: [] })).toEqual(['a3', 'a2', 'a1']);
      expect(await ids({ subject: 'gh:github.com/acme/api#7' })).toEqual(['a3', 'a2']);
      expect(await ids({ from: T0 + 10, to: T0 + 20 })).toEqual(['a2']);
      expect(await ids({ from: T0 + 11 })).toEqual(['a3']);
      expect(await ids({ to: T0 + 10 })).toEqual(['a1']);
    });

    it('shows an owner only their own rows', async () => {
      const store = make();
      await store.append(row({ id: 'a1', ownerId: 'me' }));
      await store.append(row({ id: 'a2', ownerId: 'other' }));
      expect((await store.query({ ownerId: 'me', limit: 10 })).map((r) => r.id)).toEqual(['a1']);
      expect((await store.query({ ownerId: 'other', limit: 10 })).map((r) => r.id)).toEqual(['a2']);
    });

    it('does not take a quote in a value for SQL', async () => {
      const store = make();
      const r = row({ id: "a'; DROP TABLE activity_entry; --", summary: "it's \"fine\"", subject: "x' OR '1'='1" });
      await store.append(r);
      expect(await store.query({ ownerId: 'me', subject: "x' OR '1'='1", limit: 10 })).toEqual([r]);
      expect(await store.query({ ownerId: 'me', limit: 10 })).toHaveLength(1);
    });

    describe('retention (AC-F13-4.4)', () => {
      it('removes entries older than the cutoff, except posts, which have their own', async () => {
        const store = make();
        const now = T0;
        await store.append(row({ id: 'old-sync', kind: 'sync', at: now - 100 * DAY }));
        await store.append(row({ id: 'old-run', kind: 'agent-run', at: now - 91 * DAY }));
        await store.append(row({ id: 'new-run', kind: 'agent-run', at: now - 89 * DAY }));
        await store.append(row({ id: 'old-post', kind: 'post', at: now - 200 * DAY }));
        await store.append(row({ id: 'ancient-post', kind: 'post', at: now - 400 * DAY }));
        const removed = await store.prune('me', { before: now - 90 * DAY, postsBefore: now - 365 * DAY });
        expect(removed).toBe(3);
        expect((await store.query({ ownerId: 'me', limit: 10 })).map((r) => r.id).sort()).toEqual(['new-run', 'old-post']);
      });

      it('keeps an entry exactly at the cutoff, and returns 0 when nothing is old', async () => {
        const store = make();
        await store.append(row({ id: 'edge', at: T0 - 90 * DAY }));
        expect(await store.prune('me', { before: T0 - 90 * DAY, postsBefore: T0 - 365 * DAY })).toBe(0);
        expect(await store.query({ ownerId: 'me', limit: 10 })).toHaveLength(1);
      });

      it("never touches another owner's entries", async () => {
        const store = make();
        await store.append(row({ id: 'mine', ownerId: 'me', at: T0 - 500 * DAY }));
        await store.append(row({ id: 'theirs', ownerId: 'other', at: T0 - 500 * DAY }));
        expect(await store.prune('me', { before: T0, postsBefore: T0 })).toBe(1);
        expect((await store.query({ ownerId: 'other', limit: 10 })).map((r) => r.id)).toEqual(['theirs']);
      });
    });
  });
}

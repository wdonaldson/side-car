import type { ChangeEvent, PrKey } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import type { EventLogStore, NewChangeEvent } from '../domain/event-log.js';

/**
 * One suite for the `EventLogStore` port (ADR-0011, F01 T005), run against every implementation. Behaviour belongs here;
 * what is specific to SQLite (the table, a restart) is in event-log.test.ts.
 */

export const T0 = Date.parse('2026-03-02T10:00:00Z');
export const DAY = 86_400_000;

export interface Harness {
  log: EventLogStore;
  /** Moves the clock the log stamps `ingestedAt` with. */
  setNow(at: number): void;
}

export const ev = (key: string, over: Partial<NewChangeEvent> = {}): NewChangeEvent => ({
  sourceId: 'gh-1', eventKey: key, kind: 'pr.updated', prKey: 'gh:github.com/acme/api#7' as PrKey,
  platformAt: T0 - 1000, backfill: false, payload: { updatedAt: T0 - 1000 }, ...over,
});

/** An event that names no PR and has no platform time (an internal one). */
const bare = (key: string, over: Partial<NewChangeEvent> = {}): NewChangeEvent => {
  const e: Partial<NewChangeEvent> = ev(key, over);
  delete e.prKey;
  delete e.platformAt;
  return e as NewChangeEvent;
};

const seqs = (events: readonly ChangeEvent[]): number[] => events.map((e) => e.seq);

/** A small seeded generator, so the property test is repeatable. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export function eventLogSuite(name: string, make: () => Harness): void {
  describe(`event log: ${name}`, () => {
    it('appends events with a seq, an id and the ingest time, and reads them back', async () => {
      const { log } = make();
      const r = await log.append([ev('a'), bare('b', { kind: 'pr.opened', backfill: true, payload: { n: 1, ok: true, none: null, id: 'x' } })]);
      expect(r).toEqual({ inserted: 2, duplicates: 0 });
      const [a, b] = await log.readAfter(0, 10);
      expect(a).toMatchObject({ seq: 1, sourceId: 'gh-1', eventKey: 'a', kind: 'pr.updated', prKey: 'gh:github.com/acme/api#7', platformAt: T0 - 1000, ingestedAt: T0, backfill: false });
      expect(a?.id).toMatch(/\S/);
      expect(b).toMatchObject({ seq: 2, kind: 'pr.opened', backfill: true, payload: { n: 1, ok: true, none: null, id: 'x' } });
      expect(b).not.toHaveProperty('prKey');
      expect(b).not.toHaveProperty('platformAt');
      expect(a?.id).not.toBe(b?.id);
    });

    it('inserts a key once and reports the duplicate, across calls and within one call', async () => {
      const { log } = make();
      expect(await log.append([ev('a'), ev('a'), ev('b')])).toEqual({ inserted: 2, duplicates: 1 });
      expect(await log.append([ev('a'), ev('b')])).toEqual({ inserted: 0, duplicates: 2 });
      expect((await log.readAfter(0, 10)).map((e) => e.eventKey)).toEqual(['a', 'b']);
    });

    it('treats the same key from another source as a different event', async () => {
      const { log } = make();
      expect(await log.append([ev('a'), ev('a', { sourceId: 'ado-1' })])).toEqual({ inserted: 2, duplicates: 0 });
    });

    it('keeps the first copy of a duplicate: a later body does not rewrite history', async () => {
      const { log } = make();
      await log.append([ev('a', { payload: { v: 1 } })]);
      await log.append([ev('a', { payload: { v: 2 }, backfill: true })]);
      expect(await log.readAfter(0, 10)).toMatchObject([{ payload: { v: 1 }, backfill: false }]);
    });

    it('does not use up a seq on a duplicate', async () => {
      const { log } = make();
      await log.append([ev('a')]);
      await log.append([ev('a'), ev('b')]);
      expect(seqs(await log.readAfter(0, 10))).toEqual([1, 2]);
    });

    it('reads strictly after a seq, in order, up to the limit', async () => {
      const { log } = make();
      await log.append(['a', 'b', 'c', 'd', 'e'].map((k) => ev(k)));
      expect(seqs(await log.readAfter(0, 2))).toEqual([1, 2]);
      expect(seqs(await log.readAfter(2, 2))).toEqual([3, 4]);
      expect(seqs(await log.readAfter(4, 10))).toEqual([5]);
      expect(await log.readAfter(5, 10)).toEqual([]);
      expect(await log.readAfter(0, 0)).toEqual([]);
    });

    it('returns copies: changing a result does not change the log', async () => {
      const { log } = make();
      await log.append([ev('a')]);
      const [first] = await log.readAfter(0, 1);
      (first as { payload: Record<string, unknown> }).payload['updatedAt'] = 0;
      expect((await log.readAfter(0, 1))[0]?.payload).toEqual({ updatedAt: T0 - 1000 });
    });

    it('refuses a payload that is not ids and flags: nested values, or text long enough to be PR text', async () => {
      const { log } = make();
      await expect(log.append([ev('a', { payload: { nested: { x: 1 } } as never })])).rejects.toThrow(/payload/);
      await expect(log.append([ev('b', { payload: { list: [1] } as never })])).rejects.toThrow(/payload/);
      await expect(log.append([ev('c', { payload: { title: 'x'.repeat(300) } })])).rejects.toThrow(/payload/);
      await expect(log.append([ev('d', { payload: { n: Number.NaN } })])).rejects.toThrow(/payload/);
      expect(await log.readAfter(0, 10)).toEqual([]);
    });

    it('appends a batch all or nothing', async () => {
      const { log } = make();
      await expect(log.append([ev('a'), ev('b', { payload: { bad: {} } as never })])).rejects.toThrow();
      expect(await log.readAfter(0, 10)).toEqual([]);
      expect(await log.lastSeq()).toBe(0);
    });

    describe('consumer cursors', () => {
      it('start at 0, move forward and never move back by advance', async () => {
        const { log } = make();
        await log.append(['a', 'b', 'c'].map((k) => ev(k)));
        expect(await log.cursor('facts')).toBe(0);
        await log.advance('facts', 2);
        expect(await log.cursor('facts')).toBe(2);
        await log.advance('facts', 1);
        expect(await log.cursor('facts')).toBe(2);
        expect(await log.cursor('criteria')).toBe(0);
      });

      it('cannot be advanced past the end of the log, so no event is skipped', async () => {
        const { log } = make();
        await log.append([ev('a')]);
        await expect(log.advance('facts', 2)).rejects.toThrow(RangeError);
        expect(await log.cursor('facts')).toBe(0);
      });

      it('can be reset, which is how a derivation is replayed (ADR-0011)', async () => {
        const { log } = make();
        await log.append(['a', 'b'].map((k) => ev(k)));
        await log.advance('facts', 2);
        await log.reset('facts', 0);
        expect(await log.cursor('facts')).toBe(0);
        expect(seqs(await log.readAfter(await log.cursor('facts'), 10))).toEqual([1, 2]);
        await expect(log.reset('facts', -1)).rejects.toThrow(RangeError);
      });

      it('lets a consumer resume where it stopped, with events appended meanwhile', async () => {
        const { log } = make();
        await log.append(['a', 'b'].map((k) => ev(k)));
        const first = await log.readAfter(await log.cursor('facts'), 10);
        await log.advance('facts', first.at(-1)?.seq ?? 0);
        await log.append([ev('c')]);
        expect((await log.readAfter(await log.cursor('facts'), 10)).map((e) => e.eventKey)).toEqual(['c']);
      });
    });

    describe('retention', () => {
      it('prunes events ingested before the cutoff and keeps the rest', async () => {
        const { log, setNow } = make();
        setNow(T0 - 100 * DAY);
        await log.append([ev('old1'), ev('old2')]);
        setNow(T0 - 10 * DAY);
        await log.append([ev('mid')]);
        setNow(T0);
        await log.append([ev('new')]);
        expect(await log.prune(T0 - 90 * DAY)).toBe(2);
        expect((await log.readAfter(0, 10)).map((e) => e.eventKey)).toEqual(['mid', 'new']);
        expect(await log.prune(T0 - 90 * DAY)).toBe(0);
      });

      it('never reuses a seq, even when everything was pruned', async () => {
        const { log, setNow } = make();
        setNow(T0 - 100 * DAY);
        await log.append(['a', 'b'].map((k) => ev(k)));
        await log.advance('facts', 2);
        expect(await log.prune(T0)).toBe(2);
        expect(await log.lastSeq()).toBe(2);
        setNow(T0);
        await log.append([ev('c')]);
        expect(seqs(await log.readAfter(await log.cursor('facts'), 10))).toEqual([3]);
      });

      it('lets a pruned key be seen again as new, which is right: it left the platform window long ago', async () => {
        const { log, setNow } = make();
        setNow(T0 - 100 * DAY);
        await log.append([ev('a')]);
        await log.prune(T0 - 90 * DAY);
        setNow(T0);
        expect(await log.append([ev('a')])).toEqual({ inserted: 1, duplicates: 0 });
      });
    });

    it('property: any mix of appends, duplicates and pruning keeps seq strictly increasing, unique and gap-free from the last prune, with each key once', async () => {
      for (const seed of [1, 7, 42, 2026]) {
        const { log, setNow } = make();
        const next = rng(seed);
        const seen = new Set<string>();
        let now = T0 - 200 * DAY;
        let lastSeqSeen = 0;
        for (let step = 0; step < 60; step++) {
          now += Math.floor(next() * 5 * DAY);
          setNow(now);
          const batch = Array.from({ length: Math.floor(next() * 6) }, () => ev(`k${Math.floor(next() * 25)}`, { sourceId: next() < 0.8 ? 'gh-1' : 'ado-1' }));
          const before = await log.lastSeq();
          const r = await log.append(batch);
          expect(r.inserted + r.duplicates).toBe(batch.length);
          const after = await log.lastSeq();
          expect(after - before).toBe(r.inserted);
          expect(after).toBeGreaterThanOrEqual(lastSeqSeen);
          lastSeqSeen = after;
          if (next() < 0.2) await log.prune(now - 90 * DAY);
          const all = await log.readAfter(0, 10_000);
          const sq = seqs(all);
          expect(sq).toEqual([...sq].sort((a, b) => a - b));
          expect(new Set(sq).size).toBe(sq.length);
          const keys = all.map((e) => `${e.sourceId}|${e.eventKey}`);
          expect(new Set(keys).size).toBe(keys.length);
          for (const k of keys) seen.add(k);
        }
        // Reading in pages gives the same events as reading at once.
        const whole = await log.readAfter(0, 10_000);
        const paged: ChangeEvent[] = [];
        let cursor = 0;
        for (;;) {
          const page = await log.readAfter(cursor, 7);
          if (page.length === 0) break;
          paged.push(...page);
          cursor = page.at(-1)?.seq ?? cursor;
        }
        expect(paged).toEqual(whole);
        expect(seen.size).toBeGreaterThan(0);
      }
    });
  });
}


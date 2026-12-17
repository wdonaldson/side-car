import { describe, expect, it } from 'vitest';
import type { ClosedPrRow, ClosedPrStore } from '../history/domain/closed-pr.js';

/**
 * The behaviour every closed-PR store must have (F02 T024, AC-F02-7.3): one row per owner and PR, replaced on a second
 * put, owner-scoped, removed when the PR is reopened, pruned by close date. Run it over each adapter from a `*.test.ts`
 * file; it is not a test itself.
 */
export const closedRow = (over: Partial<ClosedPrRow> & { prKey: string }): ClosedPrRow => ({
  ownerId: 'me', platform: 'github', repo: 'acme/api', number: 7, title: 'Fix the "retry" path: it’s 100% broken', author: 'Riley Quinn',
  finalState: 'merged', closedAt: 1_000, url: 'https://github.com/acme/api/pull/7', fetchedAt: 1_100,
  snapshot: {
    comments: [{ id: 'c1', at: 900, path: 'src/a.ts', line: 3, body: 'Why `x`?\nSecond line, \'quoted\' and "double".' }, { id: 'c2', at: 950, body: 'No file' }],
    votes: [{ at: 960, vote: 'approved' }],
    ai: { state: 'skipped', reason: 'over the daily cap' },
    findings: [{ id: 'f1', severity: 'high', title: 'Null deref', detail: 'd', path: 'src/a.ts', line: 9 }],
  },
  ...over,
});

export function closedPrStoreSuite(label: string, make: () => ClosedPrStore): void {
  describe(`the closed-PR store: ${label}`, () => {
    it('stores a row whole and reads it back, the snapshot included, with optional fields only where they were set', async () => {
      const store = make();
      const r = closedRow({ prKey: 'gh:1' });
      await store.put(r);
      expect(await store.get('me', 'gh:1')).toEqual(r);
      expect(await store.list('me')).toEqual([r]);
      const bare = closedRow({ prKey: 'gh:2', snapshot: { comments: [], votes: [], ai: { state: 'not-run' }, findings: [] } });
      await store.put(bare);
      expect(await store.get('me', 'gh:2')).toEqual(bare);
    });

    it('keeps one row per owner and PR: a second put replaces the first', async () => {
      const store = make();
      await store.put(closedRow({ prKey: 'gh:1', title: 'first' }));
      await store.put(closedRow({ prKey: 'gh:1', title: 'second', finalState: 'closed' }));
      const rows = await store.list('me');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ title: 'second', finalState: 'closed' });
    });

    it('returns undefined for a PR it does not hold, and keeps each owner to their own rows', async () => {
      const store = make();
      await store.put(closedRow({ prKey: 'gh:1' }));
      await store.put(closedRow({ prKey: 'gh:1', ownerId: 'you', title: 'yours' }));
      expect(await store.get('me', 'gh:9')).toBeUndefined();
      expect((await store.get('you', 'gh:1'))?.title).toBe('yours');
      expect(await store.list('nobody')).toEqual([]);
    });

    it('removes a reopened PR and says whether there was one, without touching another owner', async () => {
      const store = make();
      await store.put(closedRow({ prKey: 'gh:1' }));
      await store.put(closedRow({ prKey: 'gh:1', ownerId: 'you' }));
      expect(await store.remove('me', 'gh:1')).toBe(true);
      expect(await store.remove('me', 'gh:1')).toBe(false);
      expect(await store.get('me', 'gh:1')).toBeUndefined();
      expect(await store.get('you', 'gh:1')).toBeDefined();
    });

    it('prunes this owner’s rows closed before the cut, keeps the rest and returns how many went', async () => {
      const store = make();
      await store.put(closedRow({ prKey: 'a', closedAt: 10 }));
      await store.put(closedRow({ prKey: 'b', closedAt: 50 }));
      await store.put(closedRow({ prKey: 'c', closedAt: 100 }));
      await store.put(closedRow({ prKey: 'a', ownerId: 'you', closedAt: 10 }));
      expect(await store.prune('me', 50)).toBe(1);
      expect((await store.list('me')).map((r) => r.prKey).sort()).toEqual(['b', 'c']);
      expect(await store.list('you')).toHaveLength(1);
      expect(await store.prune('me', 0)).toBe(0);
    });
  });
}

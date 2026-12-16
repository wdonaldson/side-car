import { describe, expect, it } from 'vitest';
import type { OverrideRow, SettingsStore } from '../domain/store.js';

/**
 * The behaviour every settings store must have (ADR-0006): one value per (owner, scope, key, item), replaced in place,
 * owner-scoped, and its JSON value back as it went in. Run it over each adapter from a `*.test.ts` file; it is not a test itself.
 */
export const override = (over: Partial<OverrideRow> & { id: string }): OverrideRow => ({
  ownerId: 'me', scopeKey: 'global', layer: 'global', key: 'sync.interval', itemId: '', value: 5, updatedAt: 1_000, updatedBy: 'me', ...over,
});

export function settingsStoreSuite(label: string, make: () => SettingsStore): void {
  describe(`the settings store: ${label}`, () => {
    it('stores an override and lists it by key and scope', async () => {
      const store = make();
      const r = override({ id: 'o1', scopeKey: 'gh:github.com/acme/api', layer: 'repo', value: 15 });
      expect(await store.put(r)).toBeUndefined();
      expect(await store.list('me', 'sync.interval', ['gh:github.com/acme/api'])).toEqual([r]);
      expect(await store.list('me', 'sync.interval', ['global'])).toEqual([]);
      expect(await store.list('me', 'other.key', ['gh:github.com/acme/api'])).toEqual([]);
      expect(await store.list('me', 'sync.interval', [])).toEqual([]);
    });

    it('keeps JSON values whole: numbers, strings, booleans, null, arrays and objects', async () => {
      const store = make();
      const values: unknown[] = [0, 'text', true, false, null, [1, 'two', { three: 3 }], { days: ['mon'], start: '06:00', nested: { a: [] } }];
      for (const [i, value] of values.entries()) await store.put(override({ id: `o${i}`, key: `k.v${i}`, value }));
      for (const [i, value] of values.entries()) expect((await store.list('me', `k.v${i}`, ['global']))[0]?.value).toEqual(value);
    });

    it('replaces the row for the same (scope, key, item), returns the one it replaced, and keeps its id', async () => {
      const store = make();
      await store.put(override({ id: 'o1', value: 5, updatedAt: 1_000 }));
      const replaced = await store.put(override({ id: 'o2', value: 9, updatedAt: 2_000, updatedBy: 'other' }));
      expect(replaced).toEqual(override({ id: 'o1', value: 5, updatedAt: 1_000 }));
      expect(await store.listAll('me')).toEqual([override({ id: 'o1', value: 9, updatedAt: 2_000, updatedBy: 'other' })]);
    });

    it('tells apart the items of a merge-by-id collection', async () => {
      const store = make();
      await store.put(override({ id: 'o1', key: 'time.holidays', itemId: '2026-12-25', value: { id: '2026-12-25' } }));
      await store.put(override({ id: 'o2', key: 'time.holidays', itemId: '2027-01-01', value: { id: '2027-01-01' } }));
      expect((await store.list('me', 'time.holidays', ['global'])).map((r) => r.itemId)).toEqual(['2026-12-25', '2027-01-01']);
      expect((await store.remove('me', 'global', 'time.holidays', '2026-12-25'))?.id).toBe('o1');
      expect((await store.list('me', 'time.holidays', ['global'])).map((r) => r.itemId)).toEqual(['2027-01-01']);
    });

    it('lists every override of an owner, oldest first, and no other owner’s', async () => {
      const store = make();
      await store.put(override({ id: 'o1', key: 'a.one' }));
      await store.put(override({ id: 'o2', key: 'b.two', ownerId: 'other' }));
      await store.put(override({ id: 'o3', key: 'c.three' }));
      expect((await store.listAll('me')).map((r) => r.id)).toEqual(['o1', 'o3']);
      expect((await store.listAll('other')).map((r) => r.id)).toEqual(['o2']);
    });

    it('lets two owners hold the same (scope, key)', async () => {
      const store = make();
      await store.put(override({ id: 'o1', ownerId: 'me', value: 1 }));
      expect(await store.put(override({ id: 'o2', ownerId: 'other', value: 2 }))).toBeUndefined();
      expect((await store.list('me', 'sync.interval', ['global']))[0]?.value).toBe(1);
      expect((await store.list('other', 'sync.interval', ['global']))[0]?.value).toBe(2);
    });

    it('removes one override and returns it; removing nothing returns undefined', async () => {
      const store = make();
      await store.put(override({ id: 'o1', value: 7 }));
      expect((await store.remove('me', 'global', 'sync.interval', ''))?.value).toBe(7);
      expect(await store.listAll('me')).toEqual([]);
      expect(await store.remove('me', 'global', 'sync.interval', '')).toBeUndefined();
      await store.put(override({ id: 'o2', ownerId: 'other' }));
      expect(await store.remove('me', 'global', 'sync.interval', '')).toBeUndefined();
    });

    it('does not take a quote in a value for SQL', async () => {
      const store = make();
      const r = override({ id: "o'1", key: "x.y'; DROP TABLE setting_override; --", scopeKey: "s' OR '1'='1", value: "it's" });
      await store.put(r);
      expect(await store.list('me', r.key, [r.scopeKey])).toEqual([r]);
      expect(await store.listAll('me')).toHaveLength(1);
    });
  });
}

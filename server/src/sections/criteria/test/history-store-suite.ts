import type { CriteriaHistoryStore, NewCriterionVersion } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';

/**
 * The behaviour every criterion history store must have (F17 T009, AC-F17-1.3 and AC-F17-3.2): versions that count up per
 * (owner, scope, criterion) and never change, a stale writer refused, restore as a new latest, history that outlives the
 * criterion, and the use record the editor reads. Run it over each adapter from a `*.test.ts` file; it is not a test itself.
 */
const GLOBAL = 'global';
const REPO = 'gh:github.com/acme/api';

let n = 0;
export const row = (over: Partial<NewCriterionVersion> = {}): NewCriterionVersion => ({
  id: `V${++n}`, ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.waiting-on-me', value: JSON.stringify({ id: 'view.waiting-on-me', label: 'Waiting on me', n }),
  action: 'save', restoredFrom: null, savedAt: 1000 + n, savedBy: 'me', ...over,
});

export function criteriaHistoryStoreSuite(label: string, make: () => CriteriaHistoryStore): void {
  describe(`the criteria history store: ${label}`, () => {
    describe('versions', () => {
      it('starts at 1 and counts up, one per save, newest first when listed', async () => {
        const store = make();
        const a = await store.append(row(), 0);
        const b = await store.append(row(), 1);
        const c = await store.append(row({ action: 'disable' }), 2);
        expect([a, b, c].map((r) => (r.ok ? r.row.version : -1))).toEqual([1, 2, 3]);
        expect((await store.list('me', 'view.waiting-on-me', GLOBAL)).map((r) => [r.version, r.action])).toEqual([[3, 'disable'], [2, 'save'], [1, 'save']]);
        expect((await store.latest('me', 'view.waiting-on-me', GLOBAL))?.version).toBe(3);
      });

      it('returns the row as written, with the value untouched', async () => {
        const store = make();
        const r = row({ value: '{"label":"Wait\\u201Ding \\"on\\" me","when":{"all":[]}}' });
        const out = await store.append(r, 0);
        expect(out).toEqual({ ok: true, row: { ...r, version: 1 } });
        expect((await store.latest('me', r.criterionId, GLOBAL))?.value).toBe(r.value);
      });

      it('keeps a separate count for each scope, criterion and owner', async () => {
        const store = make();
        await store.append(row(), 0);
        await store.append(row(), 1);
        const repo = await store.append(row({ scopeKey: REPO }), 0);
        const other = await store.append(row({ criterionId: 'view.github' }), 0);
        const owner = await store.append(row({ ownerId: 'you' }), 0);
        expect([repo, other, owner].map((r) => (r.ok ? r.row.version : -1))).toEqual([1, 1, 1]);
        expect((await store.list('me', 'view.waiting-on-me', REPO)).length).toBe(1);
        expect(await store.list('you', 'view.github', GLOBAL)).toEqual([]);
      });

      it('refuses a save that starts from an old version, writes nothing, and says what the latest is', async () => {
        const store = make();
        await store.append(row(), 0);
        await store.append(row(), 1);
        expect(await store.append(row(), 1)).toEqual({ ok: false, reason: 'stale', latest: 2 });
        expect(await store.append(row(), 0)).toEqual({ ok: false, reason: 'stale', latest: 2 });
        expect(await store.append(row(), 5)).toEqual({ ok: false, reason: 'stale', latest: 2 });
        expect((await store.list('me', 'view.waiting-on-me', GLOBAL)).length).toBe(2);
        expect((await store.append(row(), 2)).ok).toBe(true);
      });

      it('records a restore as a new latest version that names the one it copied, leaving the earlier rows alone', async () => {
        const store = make();
        const first = row({ value: '{"v":"first"}' });
        await store.append(first, 0);
        await store.append(row({ value: '{"v":"second"}' }), 1);
        const restored = await store.append(row({ action: 'restore', restoredFrom: 1, value: first.value }), 2);
        expect(restored.ok && restored.row).toMatchObject({ version: 3, action: 'restore', restoredFrom: 1, value: '{"v":"first"}' });
        const all = await store.list('me', 'view.waiting-on-me', GLOBAL);
        expect(all.map((r) => [r.version, r.value])).toEqual([[3, '{"v":"first"}'], [2, '{"v":"second"}'], [1, '{"v":"first"}']]);
      });

      it('keeps a deleted criterion\'s history: a delete is one more row, and the earlier ones are still there', async () => {
        const store = make();
        await store.append(row(), 0);
        await store.append(row({ action: 'delete' }), 1);
        const all = await store.list('me', 'view.waiting-on-me', GLOBAL);
        expect(all.map((r) => r.action)).toEqual(['delete', 'save']);
        expect((await store.latest('me', 'view.waiting-on-me', GLOBAL))?.action).toBe('delete');
      });

      it('answers nothing for a criterion it has never seen', async () => {
        const store = make();
        expect(await store.latest('me', 'view.none', GLOBAL)).toBeUndefined();
        expect(await store.list('me', 'view.none', GLOBAL)).toEqual([]);
      });

      it('does not hand out its own rows: changing what it returned changes nothing stored', async () => {
        const store = make();
        await store.append(row({ value: '{"v":1}' }), 0);
        const got = await store.list('me', 'view.waiting-on-me', GLOBAL);
        (got[0] as { value: string }).value = 'changed';
        expect((await store.latest('me', 'view.waiting-on-me', GLOBAL))?.value).toBe('{"v":1}');
      });
    });

    describe('use', () => {
      const at = (day: number): number => day * 86_400_000;
      const seen = (store: CriteriaHistoryStore, ownerId = 'me', scopeKey = GLOBAL) => store.seen(ownerId, scopeKey);

      it('records the first evaluation, with no match yet', async () => {
        const store = make();
        expect(await store.markSeen({ ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.a', at: at(1), matched: false, version: 1 })).toBe(true);
        expect(await seen(store)).toEqual([{ ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.a', firstEvaluatedAt: at(1), lastMatchedAt: null, version: 1 }]);
      });

      it('sets the last match when a PR matches, and never moves the first evaluation', async () => {
        const store = make();
        await store.markSeen({ ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.a', at: at(1), matched: false, version: 1 });
        expect(await store.markSeen({ ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.a', at: at(5), matched: true, version: 1 })).toBe(true);
        expect((await seen(store))[0]).toMatchObject({ firstEvaluatedAt: at(1), lastMatchedAt: at(5) });
      });

      it('writes nothing, and says so, when neither the match nor the version changed', async () => {
        const store = make();
        await store.markSeen({ ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.a', at: at(1), matched: true, version: 2 });
        expect(await store.markSeen({ ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.a', at: at(2), matched: false, version: 2 })).toBe(false);
        expect((await seen(store))[0]).toMatchObject({ lastMatchedAt: at(1), version: 2 });
      });

      it('follows the version, and keeps the last match when a later evaluation matches nothing', async () => {
        const store = make();
        await store.markSeen({ ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.a', at: at(1), matched: true, version: 1 });
        expect(await store.markSeen({ ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.a', at: at(9), matched: false, version: 2 })).toBe(true);
        expect((await seen(store))[0]).toMatchObject({ version: 2, lastMatchedAt: at(1), firstEvaluatedAt: at(1) });
      });

      it('never moves the last match back', async () => {
        const store = make();
        await store.markSeen({ ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.a', at: at(9), matched: true, version: 1 });
        await store.markSeen({ ownerId: 'me', scopeKey: GLOBAL, criterionId: 'view.a', at: at(3), matched: true, version: 2 });
        expect((await seen(store))[0]?.lastMatchedAt).toBe(at(9));
      });

      it('lists by criterion for one owner and scope only', async () => {
        const store = make();
        for (const [owner, scope, id] of [['me', GLOBAL, 'view.b'], ['me', GLOBAL, 'view.a'], ['me', REPO, 'view.c'], ['you', GLOBAL, 'view.d']] as const) {
          await store.markSeen({ ownerId: owner, scopeKey: scope, criterionId: id, at: 1, matched: false, version: 1 });
        }
        expect((await seen(store)).map((r) => r.criterionId)).toEqual(['view.a', 'view.b']);
        expect((await seen(store, 'me', REPO)).map((r) => r.criterionId)).toEqual(['view.c']);
      });
    });
  });
}

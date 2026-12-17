import type { Clock, Ids, Principal, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createActivity, createHistory, createMemoryActivityStore, createMemoryClosedPrStore, type ClosedPrRow } from '../src/sections/activity/index.js';
import { createVisibleClosedPrs } from '../src/sections/sync/index.js';

// F01 T036 (AC-F01-4.1): every PR route reads through the exclusion filter, History's closed PRs included. A repo the user excluded is
// not listed or opened there, its rows stay, and including it again brings them back.

const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const snapshot = { comments: [], votes: [], ai: { state: 'not-run' as const }, findings: [] };
const row = (prKey: string, repo: string, platform: 'github' | 'ado', number: number): ClosedPrRow => ({
  ownerId: me.id, prKey, platform, repo, number, title: `A change ${number}`, author: 'Sofia Alvarez', finalState: platform === 'github' ? 'merged' : 'completed',
  closedAt: NOW - 3_600_000, url: 'https://example.test/pr', fetchedAt: NOW - 3_600_000, snapshot,
});

function setup() {
  const excluded = new Set<string>();
  const closed = createMemoryClosedPrStore();
  const clock: Clock = { now: () => NOW, localDay: (at = NOW) => new Date(at).toISOString().slice(0, 10) };
  const ids: Ids = { ulid: () => 'ID0001' as Ulid };
  const activity = createActivity({ store: createMemoryActivityStore(), clock, ids });
  const visible = createVisibleClosedPrs({ closed, excluded: (scope) => Promise.resolve(excluded.has(scope.key)) });
  // An interaction for every PR, so only the exclusion decides what History lists.
  const history = createHistory({ closed: visible, activity: activity.query, local: { list: () => Promise.resolve([{ kind: 'pinned', at: NOW - 1000 }]) }, clock });
  return { excluded, closed, visible, history };
}

describe('closed PRs and the exclusion of a repo @AC-F01-4.1', () => {
  it('leaves a repo the user excluded out of History, on both platforms, and brings it back when it is included again', async () => {
    const { excluded, closed, history, visible } = setup();
    const gh = 'gh:github.com/contoso/web-app#7';
    const ado = 'ado:dev.example.test/Billing/billing-api!2003';
    await closed.put(row(gh, 'contoso/web-app', 'github', 7));
    await closed.put(row(ado, 'Billing/billing-api', 'ado', 2003));
    expect((await history.list(me, {})).entries.map((e) => e.prKey).sort()).toEqual([ado, gh]);

    excluded.add('gh:github.com/contoso/web-app');
    expect((await history.list(me, {})).entries.map((e) => e.prKey)).toEqual([ado]);
    expect(await history.detail(me, gh)).toBeUndefined();
    expect(await visible.get(me.id, gh)).toBeUndefined();
    expect(await closed.get(me.id, gh)).toBeDefined(); // the row stays

    excluded.delete('gh:github.com/contoso/web-app');
    excluded.add('ado:dev.example.test/Billing/billing-api');
    expect((await history.list(me, {})).entries.map((e) => e.prKey)).toEqual([gh]);
    excluded.clear();
    expect((await history.list(me, {})).entries).toHaveLength(2);
  });

  it('does not filter writing, removal or the retention prune', async () => {
    const { excluded, closed, visible } = setup();
    const key = 'gh:github.com/contoso/web-app#8';
    excluded.add('gh:github.com/contoso/web-app');
    await visible.put(row(key, 'contoso/web-app', 'github', 8));
    expect(await closed.get(me.id, key)).toBeDefined();
    expect(await visible.remove(me.id, key)).toBe(true);
    await visible.put(row(key, 'contoso/web-app', 'github', 8));
    expect(await visible.prune(me.id, NOW)).toBe(1);
  });
});

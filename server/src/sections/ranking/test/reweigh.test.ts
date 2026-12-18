import type { Clock, Ids, Principal, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createMemoryScopeTree, createMemorySettingsStore, createSettings, createSettingsRegistry, GLOBAL } from '../../settings/index.js';
import { createFixtureQueuePort } from '../adapters/fixture-queue.js';
import { createQueue } from './views-support.js';
import { RANKING_KEYS, readRankingSettings, registerRankingSettings } from '../domain/weights.js';

// AC-F02-2.2: a weight changed in Settings re-ranks the next read, and the breakdown of each PR says what it now is. The queue
// reads the weights through the resolver on every read; nothing is rebuilt or cached.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };

function setup() {
  const tree = createMemoryScopeTree();
  const registry = createSettingsRegistry();
  registerRankingSettings(registry);
  let n = 0;
  const clock: Clock = { now: () => 5, localDay: () => '2026-12-16' };
  const ids: Ids = { ulid: () => `R${++n}` as Ulid };
  const settings = createSettings({ registry, store: createMemorySettingsStore(), tree, clock, ids });
  const queue = createQueue({ port: createFixtureQueuePort(), settings: (who) => readRankingSettings(settings.resolver, who) });
  const read = () => queue.select(me, { view: 'all', limit: '500' });
  return { settings, read };
}

const sums = (items: Awaited<ReturnType<ReturnType<typeof setup>['read']>>['items']) => items.every((i) => i.factors.reduce((t, f) => t + f.points, 0) === i.score);

describe('a changed weight re-ranks and re-explains', () => {
  it('@AC-F02-2.2 turning the age weight up moves the PRs that waited longest up, and every breakdown still sums to its score', async () => {
    const { settings, read } = setup();
    const before = await read();
    expect(sums(before.items)).toBe(true);
    const wait = (page: typeof before) => page.items.map((i) => i.waitHours);
    const lateFirst = (page: typeof before) => page.items.findIndex((i) => i.waitHours > i.p75Hours);
    const rankBefore = before.items.map((i) => i.prKey);

    await settings.set(RANKING_KEYS.age, GLOBAL, 3000, me);
    const after = await read();
    expect(sums(after.items)).toBe(true);
    expect(after.items.map((i) => i.prKey)).not.toEqual(rankBefore);
    expect(after.total).toBe(before.total);
    expect(lateFirst(after)).toBeLessThanOrEqual(lateFirst(before));
    // The top of the queue is now a PR that is past its p75, and its breakdown shows the age signal at the new weight.
    const top = after.items[0];
    expect(top && top.waitHours > top.p75Hours).toBe(true);
    const ageFactor = top?.factors.find((f) => /wait|p75|age/i.test(f.label));
    expect(ageFactor && ageFactor.points).toBeGreaterThan(100);
    expect(wait(after)).not.toEqual(wait(before));
  });

  it('@AC-F02-2.2 a weight of zero removes that signal from every breakdown and from the score', async () => {
    const { settings, read } = setup();
    const before = await read();
    expect(before.items.some((i) => i.factors.some((f) => f.label.startsWith('AI: '))), 'the fixture has PRs with AI findings').toBe(true);
    await settings.set(RANKING_KEYS.ai, GLOBAL, 0, me);
    const page = await read();
    expect(sums(page.items)).toBe(true);
    for (const i of page.items) expect(i.factors.some((f) => f.label.startsWith('AI: ')), i.prKey).toBe(false);
  });

  it('@AC-F02-2.2 @AC-F02-2.4 changing the default p75 re-holds the PRs of a team with none, and the breakdown says so', async () => {
    const { settings, read } = setup();
    const before = await read();
    const ofDefault = before.items.filter((i) => i.p75From === 'default');
    expect(ofDefault.length).toBeGreaterThan(0);
    await settings.set(RANKING_KEYS.defaultP75Hours, GLOBAL, 1, me);
    const after = await read();
    for (const i of after.items.filter((x) => x.p75From === 'default')) expect(i.p75Hours, i.prKey).toBe(1);
    for (const i of after.items.filter((x) => x.p75From === 'team')) expect(i.p75Hours, i.prKey).toBe(before.items.find((b) => b.prKey === i.prKey)?.p75Hours);
    expect(sums(after.items)).toBe(true);
  });

  it('@AC-F02-2.2 a queue built without settings keeps the port\'s own scores', async () => {
    const port = createFixtureQueuePort();
    const raw = await port.list(me);
    const page = await createQueue({ port }).select(me, { view: 'all', limit: '500' });
    expect(page.items.map((i) => i.score).sort((a, b) => a - b)).toEqual(raw.map((r) => r.score).sort((a, b) => a - b));
  });
});

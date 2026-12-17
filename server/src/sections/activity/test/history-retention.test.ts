import type { SettingsRegistry } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createMemoryClosedPrStore } from '../history/adapters/memory-closed-pr-store.js';
import { DEFAULT_HISTORY_RETENTION_DAYS } from '../history/domain/history.js';
import { HISTORY_RETENTION_KEY, pruneHistory, registerHistorySettings } from '../history/domain/retention.js';
import { closedRow } from './closed-pr-suite.js';

// F02 T026 (AC-F02-7.3): History keeps closed PRs for a retention period (setting, default 180 days); a prune removes the
// rest and says so in one Activity entry per run.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 16, 10, 0, 0);

function setup(days: number | (() => Promise<number>) = DEFAULT_HISTORY_RETENTION_DAYS) {
  const closed = createMemoryClosedPrStore();
  const recorded: string[] = [];
  const run = () => pruneHistory({ closed, ownerId: 'me', now: () => NOW, retentionDays: typeof days === 'number' ? () => Promise.resolve(days) : days, record: (d) => (recorded.push(d), Promise.resolve()) });
  return { closed, recorded, run };
}

describe('[AC-F02-7.3] the History retention setting', () => {
  it('is a Global setting, 180 days by default, in the same choices as the Activity log', () => {
    const defined: Array<Parameters<SettingsRegistry['define']>[0]> = [];
    registerHistorySettings({ define: (d: (typeof defined)[number]) => void defined.push(d) } as unknown as SettingsRegistry);
    expect(defined).toHaveLength(1);
    expect(defined[0]).toMatchObject({ key: HISTORY_RETENTION_KEY, default: 180, minScope: 'global', globalOnly: true });
    expect(HISTORY_RETENTION_KEY).toBe('history.retentionDays');
  });
});

describe('[AC-F02-7.3] the prune', () => {
  it('removes closed PRs past the retention age, keeps the rest, and records one entry that says how many', async () => {
    const { closed, recorded, run } = setup();
    await closed.put(closedRow({ prKey: 'old', closedAt: NOW - 181 * DAY }));
    await closed.put(closedRow({ prKey: 'edge', closedAt: NOW - 180 * DAY }));
    await closed.put(closedRow({ prKey: 'new', closedAt: NOW - 1 * DAY }));
    expect(await run()).toBe(1);
    expect((await closed.list('me')).map((r) => r.prKey).sort()).toEqual(['edge', 'new']);
    expect(recorded).toEqual(['History retention: removed 1 closed PR closed more than 180 days ago.']);
  });

  it('records an entry for a run that removed nothing too, so every run is visible', async () => {
    const { recorded, run } = setup(90);
    expect(await run()).toBe(0);
    expect(recorded).toEqual(['History retention: nothing older than 90 days to remove.']);
  });

  it('reads the setting at each run, so a change takes effect at the next prune', async () => {
    let days = 365;
    const { closed, run } = setup(() => Promise.resolve(days));
    await closed.put(closedRow({ prKey: 'a', closedAt: NOW - 100 * DAY }));
    expect(await run()).toBe(0);
    days = 30;
    expect(await run()).toBe(1);
  });

  it('touches only this owner, and refuses a retention that is not a whole number of days', async () => {
    const { closed, run } = setup(30);
    await closed.put(closedRow({ prKey: 'a', closedAt: 0, ownerId: 'you' }));
    await run();
    expect(await closed.list('you')).toHaveLength(1);
    await expect(setup(0).run()).rejects.toThrow(RangeError);
    await expect(setup(1.5).run()).rejects.toThrow(RangeError);
  });
});

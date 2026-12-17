import type { Clock, Ids, InteractionStore, Principal, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createSqliteClosedPrStore, createSqliteInteractionStore, ACTIVITY_V8, MIGRATIONS, openMemoryStorage } from '../../storage/index.js';
import { createMemoryActivityStore } from '../adapters/memory-store.js';
import { createActivity } from '../domain/activity.js';
import { createMemoryInteractionStore } from '../history/adapters/memory-interaction-store.js';
import { createHistory } from '../history/domain/history.js';
import { PR_INTERACTION_COLUMNS, PR_INTERACTION_SCHEMA, createInteractionRecorder, localInteractionsFrom } from '../history/domain/interactions.js';
import { closedRow } from './closed-pr-suite.js';

// F02 T023 (AC-F02-7.1): the interaction record. What the user did on a PR is recorded through one port; a closed PR with
// no interaction never shows in History, and one with a viewed file, a pin or an assignment does.

const NOW = Date.UTC(2026, 11, 16, 10, 0, 0);
const me: Principal = { id: 'me' } as Principal;
const rec = (id: string, over: Partial<Parameters<InteractionStore['record']>[0]> = {}) => ({ ownerId: 'me', prKey: 'gh:1', id, kind: 'viewed-file' as const, at: NOW, summary: 'src/a.ts', ...over });

function suite(label: string, make: () => InteractionStore): void {
  describe(`the interaction store: ${label}`, () => {
    it('keeps what was recorded whole, oldest first, for one PR of one owner', async () => {
      const s = make();
      await s.record(rec('b', { at: NOW + 10, kind: 'pinned', summary: '' }));
      await s.record(rec('a', { at: NOW }));
      await s.record(rec('c', { prKey: 'gh:2' }));
      await s.record(rec('d', { ownerId: 'you' }));
      expect(await s.list('me', 'gh:1')).toEqual([rec('a'), rec('b', { at: NOW + 10, kind: 'pinned', summary: '' })]);
      expect(await s.list('me', 'gh:9')).toEqual([]);
    });

    it('records the same id once', async () => {
      const s = make();
      await s.record(rec('a'));
      await s.record(rec('a', { summary: 'changed' }));
      expect(await s.list('me', 'gh:1')).toEqual([rec('a')]);
    });
  });
}
suite('in memory', createMemoryInteractionStore);
suite('SQLite', () => createSqliteInteractionStore(openMemoryStorage()));

describe('the table the SQLite adapter implements', () => {
  it('is the activity section’s own PR_INTERACTION_SCHEMA, as migration 8, with the columns in order', () => {
    expect(ACTIVITY_V8).toBe(PR_INTERACTION_SCHEMA);
    expect(MIGRATIONS.find((m) => m.version === 8)).toMatchObject({ section: 'activity', up: PR_INTERACTION_SCHEMA });
    const cols = (openMemoryStorage().prepare('PRAGMA table_info(pr_interaction)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual([...PR_INTERACTION_COLUMNS]);
  });
});

describe('[AC-F02-7.1] the recording port and History', () => {
  const clock: Clock = { now: () => NOW, localDay: () => '2026-12-16' };
  let n = 0;
  const ids: Ids = { ulid: () => `ID${String((n += 1)).padStart(24, '0')}` as Ulid };

  function setup() {
    const db = openMemoryStorage();
    const store = createSqliteInteractionStore(db);
    const closed = createSqliteClosedPrStore(db);
    const activity = createActivity({ store: createMemoryActivityStore(), clock, ids });
    const history = createHistory({ closed, activity: activity.query, local: localInteractionsFrom(store), clock });
    return { store, closed, history, recorder: createInteractionRecorder({ store, clock, ids }) };
  }

  it('stamps what a feature records with the time and an id', async () => {
    const { store, recorder } = setup();
    await recorder.record('me', 'gh:1', 'pinned');
    await recorder.record('me', 'gh:1', 'viewed-file', 'src/a.ts');
    const rows = await store.list('me', 'gh:1');
    expect(rows.map((r) => [r.kind, r.at, r.summary])).toEqual([['pinned', NOW, ''], ['viewed-file', NOW, 'src/a.ts']]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
  });

  it('lists a closed PR the user viewed a file of, pinned or was assigned, and never one with no interaction', async () => {
    const { closed, history, recorder } = setup();
    for (const k of ['gh:viewed', 'gh:pinned', 'gh:assigned', 'gh:untouched']) await closed.put(closedRow({ prKey: k, closedAt: NOW - 1000 }));
    await recorder.record('me', 'gh:viewed', 'viewed-file', 'src/a.ts');
    await recorder.record('me', 'gh:pinned', 'pinned');
    await recorder.record('me', 'gh:assigned', 'assigned');
    const page = await history.list(me, {});
    expect(page.entries.map((e) => e.prKey).sort()).toEqual(['gh:assigned', 'gh:pinned', 'gh:viewed']);
    expect(page.entries.find((e) => e.prKey === 'gh:pinned')?.interactions.map((i) => i.summary)).toEqual(['Pinned it']);
    expect(await history.detail(me, 'gh:untouched')).toBeUndefined();
  });

  it('keeps each user to their own interactions', async () => {
    const { closed, history, recorder } = setup();
    await closed.put(closedRow({ prKey: 'gh:1', closedAt: NOW - 1000 }));
    await recorder.record('you', 'gh:1', 'pinned');
    expect((await history.list(me, {})).total).toBe(0);
  });

  it('leaves the kinds the Activity log already covers to it, so a post is not counted twice', async () => {
    const { store } = setup();
    await store.record(rec('x', { kind: 'commented' }));
    expect(await localInteractionsFrom(store).list('me', 'gh:1')).toEqual([]);
  });
});

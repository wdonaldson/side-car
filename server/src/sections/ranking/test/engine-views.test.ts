import { describe, expect, it } from 'vitest';
import type { Criterion, PrKey, Principal } from '@prdash/contracts';
import { QUEUE_VIEW_ALIASES, QUEUE_VIEW_IDS } from '@prdash/shared';
import { createCriteriaEngine, FACT_CATALOGUE, loadBuiltinPack } from '../../criteria/index.js';
import { UnknownViewError, builtinViewSet, createFixtureQueuePort, createQueueFactProvider, createViewSetFactory, viewIdOf, type QueueRecord } from '../index.js';
import { selectQueue } from './views-support.js';

// F17 T015, AC-F17-1.1: the queue's views are `view` criteria the engine decides. The rows of a view, and the count beside it, are
// the engine's own verdicts. The engine here is reached the way the explainer reaches it (a registered provider and a snapshot of
// the engine's own), a different route from the queue's, so agreement is a finding and not a tautology.

const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const who: Principal = { id: 'u' as never, kind: 'local' };
const pack = loadBuiltinPack();
const rows = async (): Promise<QueueRecord[]> => [...(await createFixtureQueuePort(NOW).list(who))];
const GLOBAL = { level: 'global', key: 'global' } as never;

describe('the queue views are the engine\'s verdicts', () => {
  it('@AC-F17-1.1 the rows and the count of each of the 14 views equal what the engine decides through the bridge provider', async () => {
    const all = await rows();
    const byKey = new Map(all.map((r) => [r.prKey, r]));
    const engine = createCriteriaEngine({
      providers: [createQueueFactProvider({ facts: FACT_CATALOGUE, lookup: (pr) => byKey.get(pr) })],
      criteria: () => pack.criteria,
    });
    const page = selectQueue(all, { limit: '500' });
    expect(page.views.map((v) => v.id)).toEqual([...QUEUE_VIEW_IDS]);
    for (const id of QUEUE_VIEW_IDS) {
      const wanted: string[] = [];
      for (const r of all) {
        const snapshot = await engine.buildSnapshot(r.prKey as PrKey, who, GLOBAL, NOW);
        // The fast-path view reads the fact the fast-path criteria define: a PR is on it when one of them says so.
        const verdict = id === 'fast'
          ? (await engine.evaluate('fast-path', snapshot)).some((v) => v.result === true)
          : (await engine.evaluate('view', snapshot)).find((v) => v.id === QUEUE_VIEW_ALIASES[id])?.result === true;
        if (verdict) wanted.push(r.prKey);
      }
      const listed = selectQueue(all, { view: id, limit: '500' }).items.map((i) => i.prKey);
      expect(listed.sort(), id).toEqual(wanted.sort());
      expect(page.views.find((v) => v.id === id)?.count, id).toBe(wanted.length);
    }
  });

  it('every built-in view criterion has its short id, and every short id names one', () => {
    const inPack = pack.criteria.filter((c) => c.kind === 'view').map((c) => c.id);
    expect(inPack.sort()).toEqual(Object.values(QUEUE_VIEW_ALIASES).sort());
    for (const [alias, criterion] of Object.entries(QUEUE_VIEW_ALIASES)) expect(viewIdOf(criterion), criterion).toBe(alias);
  });

  it('the bridge fills only catalogue facts, each of the type the catalogue says, and no other provider owns them', () => {
    expect(() => createCriteriaEngine({ providers: [createQueueFactProvider({ facts: FACT_CATALOGUE, lookup: () => undefined })] })).not.toThrow();
  });
});

describe('views are data', () => {
  const make = createViewSetFactory({ engine: createCriteriaEngine(), now: () => NOW });
  const custom = (over: Partial<Criterion> = {}): Criterion => ({
    schemaVersion: '1.0.0', id: 'view.custom.big-and-red', kind: 'view', version: 1, label: 'Big and red', description: 'Failing checks on a big change.', enabled: true,
    when: { all: [{ fact: 'checks.required', op: 'eq', value: 'failing' }, { fact: 'size.overBudget', op: 'eq', value: true }] },
    then: { section: 'attention', order: 9, sort: 'score' }, ...over,
  });

  it('a custom view is listed after the built-ins of its group, with its own words, and selects what its criterion says', async () => {
    const all = await rows();
    const set = make(who, [...pack.criteria, custom()]);
    const page = selectQueue(all, { view: 'view.custom.big-and-red', limit: '500' }, { views: set });
    const attention = page.views.filter((v) => v.group === 'Attention').map((v) => v.id);
    expect(attention.at(-1)).toBe('view.custom.big-and-red');
    expect(page.views.find((v) => v.id === 'view.custom.big-and-red')).toMatchObject({ label: 'Big and red', hint: 'Failing checks on a big change.' });
    const expected = all.filter((r) => r.draft !== true && r.checks === 'fail' && typeof r.size.added === 'number' && Number(r.size.added) + Number(r.size.deleted) > r.size.budget);
    expect(page.items.map((i) => i.prKey).sort()).toEqual(expected.map((r) => r.prKey).sort());
    expect(page.views.find((v) => v.id === 'view.custom.big-and-red')?.count).toBe(expected.length);
  });

  it('a view over a fact the queue does not have yet is empty and says why, naming the fact and how many PRs it could not judge', async () => {
    const all = await rows();
    const set = make(who, [...pack.criteria, custom({ id: 'view.custom.linked-work', label: 'Linked work', description: 'PRs with a work item.', when: { fact: 'workItem.linked', op: 'eq', value: true } })]);
    const page = selectQueue(all, { view: 'view.custom.linked-work' }, { views: set });
    const open = all.filter((r) => r.draft !== true).length;
    expect(page.total).toBe(0);
    expect(page.views.find((v) => v.id === 'view.custom.linked-work')).toMatchObject({
      count: 0,
      hint: `PRs with a work item. ${String(open)} open PRs are not judged: it reads linked work item, which the queue does not have yet.`,
    });
    // A view over facts it does have says nothing of the kind.
    expect(page.views.find((v) => v.id === 'mine')?.hint).not.toContain('does not have yet');
  });

  it('a disabled view leaves the list, and asking for it is not found; a view that does not compile is left out and the others stay', async () => {
    const all = await rows();
    const off = pack.criteria.map((c) => (c.id === 'view.past-p75-wait' ? { ...c, enabled: false } : c));
    const set = make(who, [...off, custom({ id: 'view.custom.broken', when: { fact: 'no.such.fact', op: 'eq', value: true } })]);
    const page = selectQueue(all, {}, { views: set });
    expect(page.views.map((v) => v.id)).not.toContain('stale');
    expect(page.views.map((v) => v.id)).not.toContain('view.custom.broken');
    expect(page.views).toHaveLength(13);
    expect(() => selectQueue(all, { view: 'stale' }, { views: set })).toThrow(UnknownViewError);
  });

  it('when the default view is switched off the first view in the list is the default', async () => {
    const all = await rows();
    const set = make(who, pack.criteria.map((c) => (c.id === 'view.waiting-on-me' ? { ...c, enabled: false } : c)));
    expect(selectQueue(all, {}, { views: set }).view).toBe('raised');
  });

  it('the built-in set reads the pack, so the built-in views are data that can be edited', () => {
    expect(builtinViewSet().views.map((v) => v.criterionId)).toEqual(QUEUE_VIEW_IDS.map((id) => QUEUE_VIEW_ALIASES[id]));
  });
});

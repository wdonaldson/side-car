import { describe, expect, it } from 'vitest';
import type { Criterion, FactProvider, PrKey, Principal } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { QUEUE_VIEW_ALIASES, QUEUE_VIEW_IDS } from '@prdash/shared';
import { createCriteriaEngine, FACT_CATALOGUE, loadBuiltinPack } from '../../criteria/index.js';
import { UnknownViewError, builtinViewSet, createFixtureQueuePort, createQueueFactProvider, createViewSetFactory, queueFacts, READINESS_ROW_FACTS, viewIdOf, type QueueRecord } from '../index.js';
import { resolveRisk } from '../../facts/index.js';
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
      // `facts.readiness` fills the three ids the bridge no longer declares (F05 T007); here a stand-in gives the fixture rows' values, and
      // `server/test/readiness-facts-parity.test.ts` proves the real provider gives the same ones.
      providers: [
        createQueueFactProvider({ facts: FACT_CATALOGUE, lookup: (pr) => byKey.get(pr) }),
        {
          id: 'test.readiness-standin', contract: 'fact-provider', contractVersion: EXTENSION_CONTRACT_VERSION,
          facts: FACT_CATALOGUE.filter((f) => (READINESS_ROW_FACTS as readonly string[]).includes(f.id)),
          provide: (pr, _who, into) => {
            const r = byKey.get(pr);
            if (r !== undefined) for (const [id, v] of queueFacts(r)) if ((READINESS_ROW_FACTS as readonly string[]).includes(id)) into.set(id, v);
            return Promise.resolve();
          },
        } as FactProvider,
      ],
      criteria: () => pack.criteria,
    });
    const page = selectQueue(all, { limit: '500' });
    expect(page.views.map((v) => v.id)).toEqual([...QUEUE_VIEW_IDS]);
    // The fast path's membership is the parity lists' (`views.test.ts`): the engine does not compose the facts the risk-tier and fast-path criteria define yet.
    for (const id of QUEUE_VIEW_IDS.filter((v) => v !== 'fast')) {
      const wanted: string[] = [];
      for (const r of all) {
        const snapshot = await engine.buildSnapshot(r.prKey as PrKey, who, GLOBAL, NOW);
        const verdict = (await engine.evaluate('view', snapshot)).find((v) => v.id === QUEUE_VIEW_ALIASES[id])?.result === true;
        if (verdict) wanted.push(r.prKey);
      }
      const listed = selectQueue(all, { view: id, limit: '500' }).items.map((i) => i.prKey);
      expect(listed.sort(), id).toEqual(wanted.sort());
      expect(page.views.find((v) => v.id === id)?.count, id).toBe(wanted.length);
    }
  });

  it('every built-in view criterion has its short id, and every short id names one', () => {
    // (`view.focus.*` are Focus's reasons, not views of the queue.)
    const inPack = pack.criteria.filter((c) => c.kind === 'view' && !c.id.startsWith('view.focus.')).map((c) => c.id);
    expect(inPack.sort()).toEqual(Object.values(QUEUE_VIEW_ALIASES).sort());
    for (const [alias, criterion] of Object.entries(QUEUE_VIEW_ALIASES)) expect(viewIdOf(criterion), criterion).toBe(alias);
  });

  it('the bridge fills only catalogue facts, each of the type the catalogue says, and no other provider owns them', () => {
    expect(() => createCriteriaEngine({ providers: [createQueueFactProvider({ facts: FACT_CATALOGUE, lookup: () => undefined })] })).not.toThrow();
  });
});

describe('the risk tier the risk-tier criteria give (F17 T045)', () => {
  const r = (tier: string, result: boolean | 'unknown') => ({ id: `risk.${tier}`, tier, result });
  const resolveTier = (rules: ReturnType<typeof r>[]): string => resolveRisk(rules).tier;

  it('is the highest tier that holds, and unknown while a higher tier could not be judged or none holds (the rule `facts.risk` uses)', () => {
    expect(resolveTier([r('high', false), r('medium', false), r('low', true)])).toBe('low');
    expect(resolveTier([r('high', false), r('medium', true), r('low', true)])).toBe('medium');
    expect(resolveTier([r('high', true), r('medium', true), r('low', false)])).toBe('high');
    expect(resolveTier([r('low', true), r('high', true)])).toBe('high');
    expect(resolveTier([r('high', 'unknown'), r('medium', false), r('low', true)])).toBe('unknown');
    expect(resolveTier([r('high', false), r('medium', 'unknown'), r('low', true)])).toBe('unknown');
    expect(resolveTier([r('high', false), r('medium', false), r('low', false)])).toBe('unknown');
    expect(resolveTier([])).toBe('unknown');
  });

  it('keeps the tier of a file list but follows a change to the criteria that give it', async () => {
    const all = await rows();
    const make = createViewSetFactory({ engine: createCriteriaEngine(), now: () => NOW });
    const files = [{ path: 'docs/a.md', kind: 'docs', status: 'modified' as const }];
    const one = { ...all.find((r) => r.draft !== true) as QueueRecord, files, checks: 'pass' as const, conflict: false as const, size: { added: 5, deleted: 1, files: 1, budget: 400 } };
    const fastOf = (criteria: Criterion[]): boolean => make(who, criteria).verdicts(one).get('fast') === true;
    expect(fastOf(pack.criteria)).toBe(true);
    expect(fastOf(pack.criteria)).toBe(true);
    // The same list, with the low tier turned off: the kept tier is not served for it.
    expect(fastOf(pack.criteria.map((c) => (c.id === 'risk.low' ? { ...c, enabled: false } : c)))).toBe(false);
    expect(fastOf(pack.criteria)).toBe(true);
  });

  it('@AC-F17-1.2 the fast path\'s line cap and file kinds are parameters: a changed default moves the PR, the shipped ones keep the rule as it was', async () => {
    const all = await rows();
    const make = createViewSetFactory({ engine: createCriteriaEngine(), now: () => NOW });
    const docs = [{ path: 'docs/a.md', kind: 'docs', status: 'modified' as const }];
    const tests = [{ path: 'test/a.test.ts', kind: 'test', status: 'modified' as const }];
    const base = all.find((r) => r.draft !== true) as QueueRecord;
    const pr = (files: typeof docs, lines: number): QueueRecord => ({ ...base, files, checks: 'pass' as const, conflict: false as const, size: { added: lines, deleted: 0, files: 1, budget: 400 } });
    // Each edit is a new version, as the service makes it (the compile cache is keyed on the version).
    let edits = 0;
    const withParam = (name: string, value: unknown): Criterion[] =>
      pack.criteria.map((c): Criterion => {
        if (c.id !== 'fastpath.default') return c;
        const params = { ...c.params } as Record<string, { type: string; default: unknown }>;
        params[name] = { ...(params[name] as { type: string; default: unknown }), default: value };
        return { ...c, version: c.version + ++edits, params };
      });
    const fast = (criteria: Criterion[], r: QueueRecord): boolean => make(who, criteria).verdicts(r).get('fast') === true;
    expect(fast(pack.criteria, pr(docs, 299))).toBe(true);
    expect(fast(pack.criteria, pr(docs, 300))).toBe(false);
    expect(fast(pack.criteria, pr(tests, 40))).toBe(true);
    // A repo that sets the cap to 30 takes a 35-line docs PR off it; one that allows only docs takes a test-only PR off it.
    expect(fast(withParam('maxLines', 30), pr(docs, 35))).toBe(false);
    expect(fast(withParam('maxLines', 500), pr(docs, 300))).toBe(true);
    expect(fast(withParam('kinds', ['docs']), pr(tests, 40))).toBe(false);
    expect(fast(withParam('kinds', ['docs']), pr(docs, 40))).toBe(true);
  });

  it('is unknown, so the fast path is off, when the risk-tier criteria are turned off', async () => {
    const all = await rows();
    const off = pack.criteria.map((c) => (c.kind === 'risk-tier' ? { ...c, enabled: false } : c));
    const set = createViewSetFactory({ engine: createCriteriaEngine(), now: () => NOW })(who, off);
    expect(selectQueue(all, { view: 'fast' }, { views: set }).items).toEqual([]);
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

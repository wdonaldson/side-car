import type { Criterion, FactProvider, LowerFacts, PrKey, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { FACT_CATALOGUE, createCriteriaEngine } from '../index.js';
import { criterion } from './helpers.js';
import { factDefinition, validateCriterion, catalogueIds } from './internal.js';

// F04 T002 (#49): the engine can run a provider above another. A provider that declares a stratum is run after the strata below it
// and is given a read-only view of what they filled; a provider that declares none is unchanged. The catalogue and the agent-detector
// criterion gain what the provenance and risk providers fill and read.

const GLOBAL: ScopeRef = { level: 'global', key: 'global' };
const PRINCIPAL: Principal = { id: '01KITKITKITKITKITKITKITKIT' as Ulid, kind: 'local' };
const GH = 'gh:github.com/acme/api#1' as PrKey;
const defs = (...ids: string[]) => FACT_CATALOGUE.filter((f) => ids.includes(f.id));

type Provide = (into: Map<string, unknown>, lower: LowerFacts | undefined) => void | Promise<void>;
function provider(id: string, ids: string[], provide: Provide, stratum?: 0 | 1 | 2): FactProvider {
  return {
    id, contract: 'fact-provider', contractVersion: EXTENSION_CONTRACT_VERSION, facts: defs(...ids), ...(stratum === undefined ? {} : { stratum }),
    async provide() { /* the engine calls provideAbove */ },
    async provideAbove(_pr, _p, into, lower) { await provide(into, lower); },
  };
}
const build = (providers: FactProvider[]) => createCriteriaEngine({ providers }).buildSnapshot(GH, PRINCIPAL, GLOBAL, 0);

describe('a provider above another', () => {
  const base = provider('base', ['platform', 'author.accountKind'], (into) => { into.set('platform', 'github'); into.set('author.accountKind', 'bot'); }, 0);

  it('reads what a stratum-0 provider filled, whatever order they were registered in', async () => {
    const seen: unknown[] = [];
    const above = provider('above', ['author.type'], (into, lower) => { seen.push(lower?.get('author.accountKind')); into.set('author.type', lower?.get('author.accountKind') === 'bot' ? 'bot' : 'human'); }, 1);
    for (const order of [[base, above], [above, base]]) {
      seen.length = 0;
      const s = await build(order);
      expect(seen).toEqual(['bot']);
      expect(s.get('author.type')).toBe('bot');
    }
  });

  it('gives a stratum-2 provider what strata 0 and 1 filled, and a stratum-1 provider nothing of stratum 1 or 2', async () => {
    const one = provider('one', ['author.type'], (into, lower) => { expect(lower?.get('author.agentRule')).toBe('unknown'); into.set('author.type', 'agent'); }, 1);
    const sibling = provider('sibling', ['author.agentName'], (into, lower) => { expect(lower?.get('author.type')).toBe('unknown'); into.set('author.agentName', 'acme'); }, 1);
    let two: unknown[] = [];
    const above = provider('two', ['risk.matchedPath'], (into, lower) => { two = [lower?.get('author.accountKind'), lower?.get('author.type'), lower?.get('author.agentName'), lower?.get('risk.matchedPath')]; into.set('risk.matchedPath', 'a/b'); }, 2);
    const s = await build([above, sibling, one, base]);
    expect(two).toEqual(['bot', 'agent', 'acme', 'unknown']);
    expect(s.get('risk.matchedPath')).toBe('a/b');
  });

  it('shows unknown for a fact nobody filled or that the catalogue does not define, and the view has no way to write', async () => {
    let view: LowerFacts | undefined;
    const above = provider('above', ['author.type'], (_into, lower) => { view = lower; }, 1);
    await build([base, above]);
    expect(view?.get('assignees')).toBe('unknown');
    expect(view?.get('made.up')).toBe('unknown');
    expect(Object.keys(view ?? {})).toEqual(['get']);
  });

  it('cannot fill another provider\'s fact: it is refused at registration, and a value it sets for a fact it did not declare is dropped', async () => {
    const e = createCriteriaEngine({ providers: [base] });
    expect(() => e.registerProvider(provider('thief', ['author.accountKind'], () => undefined, 1))).toThrow(/already provided by "base"/);
    const above = provider('above', ['author.type'], (into) => { into.set('author.type', 'agent'); into.set('author.accountKind', 'person'); }, 1);
    const s = await build([base, above]);
    expect(s.get('author.accountKind')).toBe('bot');
    expect(s.get('author.type')).toBe('agent');
  });

  it('leaves a provider with no stratum and no provideAbove as it was: run with the first group, and a sibling in the group sees nothing of it', async () => {
    let view: LowerFacts | undefined;
    const old: FactProvider = { id: 'old', contract: 'fact-provider', contractVersion: EXTENSION_CONTRACT_VERSION, facts: defs('isDraft'), async provide(_pr, _p, into) { into.set('isDraft', true); } };
    const sibling = provider('sibling', ['platform'], (into, lower) => { view = lower; into.set('platform', 'github'); });
    const s = await build([old, sibling]);
    expect(s.get('isDraft')).toBe(true);
    expect(view?.get('isDraft')).toBe('unknown');
    expect(old.stratum).toBeUndefined();
    expect(old.provideAbove).toBeUndefined();
  });

  it('makes only its own facts unknown when it fails, and a failure below shows as unknown above, without stopping it', async () => {
    const failing = provider('base', ['platform', 'author.accountKind'], () => { throw new Error('boom'); }, 0);
    const above = provider('above', ['author.type'], (into, lower) => { into.set('author.type', lower?.get('author.accountKind') === 'unknown' ? 'unknown' : 'agent'); }, 1);
    const other = provider('other', ['isDraft'], (into) => { into.set('isDraft', false); }, 0);
    const e = createCriteriaEngine({ providers: [failing, above, other] });
    const s = await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, 0);
    expect([s.get('author.accountKind'), s.get('author.type'), s.get('isDraft')]).toEqual(['unknown', 'unknown', false]);
    expect(e.providerFailures()).toEqual([{ provider: 'base', message: 'boom' }]);
    const aboveFails = provider('above', ['author.type'], () => { throw new Error('later'); }, 1);
    const s2 = await createCriteriaEngine({ providers: [base, aboveFails] }).buildSnapshot(GH, PRINCIPAL, GLOBAL, 0);
    expect([s2.get('author.accountKind'), s2.get('author.type')]).toEqual(['bot', 'unknown']);
  });

  it('runs the providers of one stratum together, and one stratum after the one below it has finished', async () => {
    const log: string[] = [];
    const slow = (id: string, fact: string, stratum: 0 | 1, ms: number) => provider(id, [fact], async (into) => { log.push(`${id}:start`); await new Promise((r) => setTimeout(r, ms)); log.push(`${id}:end`); into.set(fact, true); }, stratum);
    await build([slow('a', 'isDraft', 0, 20), slow('b', 'readiness.conflict', 0, 5), slow('c', 'wait.onViewer', 1, 0)]);
    expect(log.indexOf('b:start')).toBeLessThan(log.indexOf('a:end'));
    expect(log.indexOf('c:start')).toBeGreaterThan(log.indexOf('a:end'));
  });
});

describe('the facts and the criterion field F04 adds', () => {
  it('defines the four facts with their owner, stratum and type', () => {
    const pick = (id: string) => { const f = factDefinition(id); return [f?.type, f?.section, f?.stratum, f?.origin]; };
    expect(pick('author.accountKind')).toEqual(['enum', 'facts', 0, 'platform']);
    expect(factDefinition('author.accountKind')?.enumValues).toEqual(['person', 'service', 'bot']);
    expect(pick('assignees')).toEqual(['ref[]', 'facts', 0, 'platform']);
    expect(pick('author.agentRule')).toEqual(['ref', 'facts', 1, 'derived']);
    expect(pick('risk.matchedPath')).toEqual(['string', 'facts', 2, 'derived']);
  });

  it('answers unknown for assignees on Azure DevOps, which has none', async () => {
    const p = provider('p', ['platform', 'assignees'], (into) => { into.set('platform', 'ado'); into.set('assignees', ['ada']); });
    const ado = await createCriteriaEngine({ providers: [p] }).buildSnapshot('ado:contoso/web/repo#2' as PrKey, PRINCIPAL, GLOBAL, 0);
    expect(ado.get('assignees')).toBe('unknown');
  });

  const detector = (then: Record<string, unknown>): Criterion => criterion({ fact: 'headBranch', op: 'glob', value: 'agent/*' }, { id: 'agent.sample', kind: 'agent-detector', then } as Partial<Criterion>);
  const issues = (c: Criterion) => validateCriterion(c, { facts: catalogueIds(), ops: new Set(['glob', 'eq']) });

  it('accepts an agent-detector with no type (as every stored one is), and with agent or bot', () => {
    expect(issues(detector({ agent: 'acme', confidence: 0.9 }))).toEqual([]);
    expect(issues(detector({ agent: 'acme', confidence: 0.9, type: 'agent' }))).toEqual([]);
    expect(issues(detector({ agent: 'acme', confidence: 0.9, type: 'bot' }))).toEqual([]);
  });

  it('refuses any other type, and a type on a kind that has none', () => {
    expect(issues(detector({ agent: 'acme', confidence: 0.9, type: 'human' })).map((i) => i.path)).toEqual(['then.type']);
    expect(issues(criterion({ fact: 'headBranch', op: 'glob', value: 'x' }, { then: { section: 'my-queue', type: 'bot' } } as Partial<Criterion>)).length).toBeGreaterThan(0);
  });
});

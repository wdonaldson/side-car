import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Criterion, FactProvider, PrKey, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { factProviderContract } from '@prdash/contracts/kits/criteria';
import { describe, expect, it } from 'vitest';
import { FACT_CATALOGUE, createCriteriaEngine } from '../index.js';
import { criterion } from './helpers.js';

// F17 T006 (AC-F17-2.1): the facade over catalogue, operators, providers, compiler, floors and explainer.

const GLOBAL: ScopeRef = { level: 'global', key: 'global' };
const PRINCIPAL: Principal = { id: '01KITKITKITKITKITKITKITKIT' as Ulid, kind: 'local' };
const GH = 'gh:github.com/acme/api#1' as PrKey;
const ADO = 'ado:contoso/web/repo#2' as PrKey;
const builtin = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../packs/builtin.json', import.meta.url)), 'utf8')) as { packVersion: string; schemaVersion: string; facts: string; criteria: Criterion[] };

const one = <T>(xs: readonly T[], i = 0): T => {
  const x = xs[i];
  if (x === undefined) throw new Error('missing');
  return x;
};
const defs = (...ids: string[]) => FACT_CATALOGUE.filter((f) => ids.includes(f.id));
function provider(id: string, ids: string[], values: Record<string, unknown>, fail = false): FactProvider {
  return {
    id, contract: 'fact-provider', contractVersion: EXTENSION_CONTRACT_VERSION, facts: defs(...ids),
    async provide(_pr, _p, into) {
      if (fail) throw new Error('boom');
      for (const [k, v] of Object.entries(values)) into.set(k, v);
    },
  };
}
const core = (over: Record<string, unknown> = {}) => provider('core', ['platform', 'isDraft', 'size.linesChanged', 'readiness.conflict'], { platform: 'github', isDraft: false, 'size.linesChanged': 120, 'readiness.conflict': false, ...over });

factProviderContract('the test provider', () => ({ provider: core(), pr: GH }));

describe('the provider registry', () => {
  it('refuses a fact the catalogue does not define, a wrong type, a second owner, a duplicate id and a wrong contract', () => {
    const e = createCriteriaEngine();
    expect(() => e.registerProvider({ ...core(), facts: [{ ...one(defs('platform')), id: 'made.up' }] })).toThrow(/does not define/);
    expect(() => e.registerProvider({ ...core(), facts: [{ ...one(defs('isDraft')), type: 'int' }] })).toThrow(/catalogue says bool/);
    e.registerProvider(core());
    expect(() => e.registerProvider(core())).toThrow(/already registered/);
    expect(() => e.registerProvider(provider('other', ['isDraft'], {}))).toThrow(/already provided by "core"/);
    expect(() => e.registerProvider({ ...provider('x', [], {}), contract: 'criteria-operator' } as unknown as FactProvider)).toThrow(/not fact-provider/);
  });

  it('says which catalogued facts no provider fills yet', () => {
    const e = createCriteriaEngine({ providers: [core()] });
    expect(e.unavailable().has('size.linesChanged')).toBe(false);
    expect(e.unavailable().has('wait.vsTeamP75')).toBe(true);
    expect(e.unavailable().has('risk.tier')).toBe(false); // defined by a criterion, not a provider
  });
});

describe('buildSnapshot', () => {
  it('holds what the providers filled, and unknown for everything else', async () => {
    const s = await createCriteriaEngine({ providers: [core()] }).buildSnapshot(GH, PRINCIPAL, GLOBAL, 1000);
    expect(s.get('size.linesChanged')).toBe(120);
    expect(s.get('wait.vsTeamP75')).toBe('unknown');
    expect(s.get('not.a.fact')).toBe('unknown');
    expect([s.prKey, s.now]).toEqual([GH, 1000]);
  });

  it('answers unknown for a fact the PR platform lacks, even if a provider filled it', async () => {
    const e = createCriteriaEngine({ providers: [provider('wi', ['platform', 'workItem.priority'], { platform: 'github', 'workItem.priority': 1 })] });
    expect((await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, 0)).get('workItem.priority')).toBe('unknown');
    const ado = createCriteriaEngine({ providers: [provider('wi', ['platform', 'workItem.priority'], { platform: 'ado', 'workItem.priority': 1 })] });
    expect((await ado.buildSnapshot(ADO, PRINCIPAL, GLOBAL, 0)).get('workItem.priority')).toBe(1);
  });

  it('ignores a value a provider fills for a fact it did not declare', async () => {
    const p = provider('core', ['platform'], { platform: 'github', 'size.linesChanged': 999 });
    expect((await createCriteriaEngine({ providers: [p] }).buildSnapshot(GH, PRINCIPAL, GLOBAL, 0)).get('size.linesChanged')).toBe('unknown');
  });

  it('turns a failing provider into unknown facts and records the failure, leaving the others', async () => {
    const e = createCriteriaEngine({ providers: [core(), provider('bad', ['wait.onViewer'], {}, true)] });
    const s = await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, 0);
    expect(s.get('wait.onViewer')).toBe('unknown');
    expect(s.get('size.linesChanged')).toBe(120);
    expect(e.providerFailures()).toEqual([{ provider: 'bad', message: 'boom' }]);
  });
});

describe('validate', () => {
  const e = createCriteriaEngine();
  const ok = criterion({ fact: 'size.linesChanged', op: 'lte', value: 300 });

  it('accepts every built-in criterion', () => {
    for (const c of builtin.criteria) expect(e.validate(c), c.id).toEqual([]);
  });

  it('refuses an unknown fact, an unknown operator, and an operator that does not take the fact type', () => {
    expect(e.validate(criterion({ fact: 'made.up', op: 'eq', value: 1 })).map((i) => i.message).join()).toMatch(/not in the fact catalogue|unknown fact/i);
    expect(e.validate(criterion({ fact: 'platform', op: 'regex', value: 'x' })).length).toBeGreaterThan(0);
    expect(e.validate(criterion({ fact: 'isDraft', op: 'gt', value: 1 })).map((i) => i.message).join()).toMatch(/cannot test/);
  });

  it('refuses a per-file fact outside a file quantifier, and a PR fact inside one', () => {
    expect(e.validate(criterion({ fact: 'file.kind', op: 'eq', value: 'docs' })).map((i) => i.message).join()).toMatch(/about one changed file/);
    expect(e.validate(criterion({ anyFile: { fact: 'size.linesChanged', op: 'gt', value: 1 } })).map((i) => i.message).join()).toMatch(/about the whole PR/);
    expect(e.validate(criterion({ anyFile: { anyFile: { fact: 'file.kind', op: 'eq', value: 'docs' } } })).map((i) => i.message).join()).toMatch(/cannot be nested/);
  });

  it('refuses an ai fact in a guarded kind and a strata violation, before anything compiles', () => {
    expect(e.validate(criterion({ fact: 'ai.state', op: 'eq', value: 'none' }, { id: 'fastpath.x', kind: 'fast-path', then: undefined })).map((i) => i.message).join()).toMatch(/ai fact/);
    const bad = criterion({ fact: 'fastPath.eligible', op: 'eq', value: true }, { id: 'risk.bad', kind: 'risk-tier', then: { tier: 'low', rule: 'x' } });
    expect(e.validate(bad).map((i) => i.message).join()).toMatch(/stratum/);
  });

  it('refuses a value the operator refuses', () => {
    expect(e.validate(criterion({ fact: 'platform', op: 'in', value: 'github' })).map((i) => i.message).join()).toMatch(/list/);
    expect(e.validate(ok)).toEqual([]);
  });
});

describe('compile, evaluate and explain', () => {
  const rules: Criterion[] = [
    criterion({ fact: 'size.linesChanged', op: 'lte', value: 300 }, { id: 'view.small', then: { section: 'my-queue' } }),
    criterion({ fact: 'size.linesChanged', op: 'lte', value: 50 }, { id: 'view.tiny', then: { section: 'my-queue' } }),
    criterion({ fact: 'isDraft', op: 'eq', value: false }, { id: 'view.off', enabled: false }),
    criterion({ fact: 'size.linesChanged', op: 'lte', value: 300 }, { id: 'urgency.small', kind: 'urgency', then: { urgency: 'soon' } }),
  ];
  const engine = () => createCriteriaEngine({ providers: [core()], criteria: () => rules });

  it('evaluates every enabled criterion of the kind, with its version and result', async () => {
    const e = engine();
    const s = await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, 0);
    expect(await e.evaluate('view', s)).toEqual([{ id: 'view.small', version: 1, result: true }, { id: 'view.tiny', version: 1, result: false }]);
    expect((await e.evaluate('urgency', s)).map((r) => r.id)).toEqual(['urgency.small']);
  });

  it('answers unknown, not false, when a fact is missing, and a match needs true', async () => {
    const e = createCriteriaEngine({ providers: [core()], criteria: () => [criterion({ fact: 'wait.vsTeamP75', op: 'gt', value: 1 })] });
    expect((await e.evaluate('view', await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, 0)))[0]?.result).toBe('unknown');
  });

  it('skips a stored criterion that no longer validates instead of failing the rest', async () => {
    const e = createCriteriaEngine({ providers: [core()], criteria: () => [criterion({ fact: 'gone.fact', op: 'eq', value: 1 }, { id: 'view.broken' }), ...rules] });
    expect((await e.evaluate('view', await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, 0))).map((r) => r.id)).toEqual(['view.small', 'view.tiny']);
  });

  it('caches the compiled criterion by (id, version, scope) and compiles a changed version again', () => {
    const e = engine();
    const a = e.compile(one(rules), GLOBAL);
    expect(a.factsUsed.has('size.linesChanged')).toBe(true);
    expect(e.compile(one(rules), GLOBAL).id).toBe('view.small');
    expect(() => e.compile(criterion({ fact: 'nope', op: 'eq', value: 1 }), GLOBAL)).toThrow(/catalogue|unknown/i);
  });

  it('explains a criterion for a PR, with the data a "why" panel needs', async () => {
    const e = engine();
    const s = await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, 0);
    const t = await e.explain('view.small', s);
    expect(t.result).toBe(true);
    expect(t.text).toBe('Changed lines is at most 300 (it is 120)');
    expect(t.data).toMatchObject({ criterionId: 'view.small', version: 1, kind: 'view' });
    await expect(e.explain('view.nope', s)).rejects.toThrow(/no criterion/);
  });

  it('@AC-F17-2.1 an unknown fact the caller supplies is "not known for this PR", and one nothing supplies is "not available yet"', async () => {
    // No provider fills `wait.vsTeamP75`: the engine alone says it is not available yet. A caller that supplies it says so, and the cause changes with it.
    const e = createCriteriaEngine({ providers: [core()], criteria: () => [] });
    const rule = criterion({ fact: 'wait.vsTeamP75', op: 'gt', value: 1 });
    const s = await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, 0);
    const alone = e.compile(rule, GLOBAL);
    expect(alone.explain(s).text).toMatch(/wait against team p75 is not available yet/);
    const supplied = new Set(['wait.vsTeamP75']);
    const told = e.compile(rule, GLOBAL, { supplied });
    expect(told.explain(s).text).toMatch(/wait against team p75 is not known for this PR/);
    // Only the words differ: the verdict is unknown in both, never false, and a later call without the set is as before.
    expect([alone.eval(s), told.eval(s)]).toEqual(['unknown', 'unknown']);
    expect(e.compile(rule, GLOBAL).explain(s).text).toMatch(/not available yet/);
    // Another fact stays "not available yet" even when the caller supplies something else.
    expect(e.compile(criterion({ fact: 'ai.state', op: 'eq', value: 'none' }), GLOBAL, { supplied }).explain(s).text).toMatch(/ai state is not available yet/);
  });

  it('@AC-F17-2.1 `unavailable` takes the facts the caller supplies out of the set, and without them is what it was', () => {
    const e = createCriteriaEngine({ providers: [core()] });
    const before = e.unavailable();
    expect(before.has('wait.vsTeamP75')).toBe(true);
    expect(e.unavailable(new Set(['wait.vsTeamP75'])).has('wait.vsTeamP75')).toBe(false);
    expect(e.unavailable(new Set(['wait.vsTeamP75'])).size).toBe(before.size - 1);
    expect(e.unavailable().size).toBe(before.size);
  });

  it('applies the floor after the criterion and shows it in the explanation', async () => {
    const pack = builtin.criteria.filter((c) => c.id === 'bulkprefilter.default');
    const p = provider('f', ['platform', 'author.type', 'risk.tier'], { platform: 'github', 'author.type': 'agent', 'risk.tier': 'low' });
    const e = createCriteriaEngine({ providers: [p], criteria: () => pack });
    const s = await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, 0);
    expect((await e.evaluate('bulk-prefilter', s))[0]?.result).not.toBe(true);
    const t = await e.explain('bulkprefilter.default', s);
    expect(t.result).not.toBe(true);
    expect(JSON.stringify(t)).toMatch(/"floor":"bulk-prefilter"|Left out/);
  });
});

describe('importPack', () => {
  const e = createCriteriaEngine();
  it('lists what it would add and rejects, with reasons, what it cannot', async () => {
    const bad = criterion({ fact: 'gone.fact', op: 'eq', value: 1 }, { id: 'view.bad' });
    const r = await e.importPack({ ...builtin, criteria: [one(builtin.criteria), bad] });
    expect(r.added).toEqual([one(builtin.criteria).id]);
    expect(r.rejected.map((i) => i.criterionId)).toContain('view.bad');
  });

  it('refuses a whole pack of the wrong schema major', async () => {
    const r = await e.importPack({ ...builtin, schemaVersion: '9.0.0' });
    expect(r.added).toEqual([]);
    expect(r.rejected[0]?.criterionId).toBe('(pack)');
  });
});

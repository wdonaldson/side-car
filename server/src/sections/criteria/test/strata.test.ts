import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Criterion, FactDefinition } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { FACT_CATALOGUE, evaluationOrder, strataIssues, stratumOf } from './internal.js';
import { criterion } from './helpers.js';

// F17 T003: a criterion that defines a fact may read only lower strata; a cycle is rejected with the cycle named.

const catalogue = new Map<string, FactDefinition>(FACT_CATALOGUE.map((f) => [f.id, f]));
const builtin = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../packs/builtin.json', import.meta.url)), 'utf8')) as { criteria: Criterion[] };

describe('strata', () => {
  it('holds for every built-in criterion', () => {
    expect(strataIssues(builtin.criteria, catalogue)).toEqual([]);
  });

  it('puts risk tiers before the fast path, and the fast path before the views that read it', () => {
    const order = evaluationOrder(builtin.criteria, catalogue).map((c) => c.kind);
    const first = (k: string): number => order.indexOf(k as never);
    const last = (k: string): number => order.lastIndexOf(k as never);
    expect(last('agent-detector')).toBeLessThan(first('risk-tier'));
    expect(last('risk-tier')).toBeLessThan(first('fast-path'));
    expect(last('fast-path')).toBeLessThan(first('view'));
    expect(stratumOf({ kind: 'view' }, catalogue)).toBeUndefined();
  });

  it('rejects a criterion that defines a fact and reads one at or above it', () => {
    const bad = criterion({ fact: 'fastPath.eligible', op: 'eq', value: true }, { id: 'risk.bad', kind: 'risk-tier', then: { tier: 'low', rule: 'x' } });
    const issues = strataIssues([bad], catalogue);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toMatch(/fastPath\.eligible \(stratum 3\).*stratum 2/);
  });

  it('rejects a cycle between two criteria, naming it', () => {
    const cat = new Map(catalogue);
    // make the two facts the same stratum so the stratum rule alone does not catch it
    cat.set('risk.tier', { ...(catalogue.get('risk.tier') as FactDefinition), stratum: 3 });
    cat.set('fastPath.eligible', { ...(catalogue.get('fastPath.eligible') as FactDefinition), stratum: 4 });
    const a = criterion({ fact: 'fastPath.eligible', op: 'eq', value: true }, { id: 'risk.a', kind: 'risk-tier', then: { tier: 'low', rule: 'x' } });
    const b = criterion({ fact: 'risk.tier', op: 'eq', value: 'low' }, { id: 'fastpath.b', kind: 'fast-path' });
    const issues = strataIssues([a, b], cat);
    expect(issues.some((i) => /forms a cycle: .*risk\.a.*fastpath\.b/.test(i.message))).toBe(true);
  });
});

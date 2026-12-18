import type { Trace } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { RISK_TIERS, firstPath, resolveRisk, type RiskRuleResult } from '../domain/risk.js';

// F04 T011 (AC-F04-3.1, decision D1): the risk tier as a pure table. The highest matching tier wins whatever the order of the rules;
// a rule that could not be judged and could set a higher tier makes the tier unknown; no rule matching is unknown, never low.

const r = (id: string, tier: string, result: RiskRuleResult['result']): RiskRuleResult => ({ id, tier, result });

describe('the risk tier', () => {
  it.each([
    ['one matching rule sets its tier', [r('risk.high', 'high', true), r('risk.low', 'low', false)], { tier: 'high', ruleMatched: 'risk.high' }],
    ['overlapping rules: the highest tier wins', [r('risk.high', 'high', true), r('risk.medium', 'medium', true), r('risk.low', 'low', true)], { tier: 'high', ruleMatched: 'risk.high' }],
    ['a low rule listed first does not lower a later high rule', [r('risk.low', 'low', true), r('risk.high', 'high', true)], { tier: 'high', ruleMatched: 'risk.high' }],
    ['two rules at the top tier: the earlier is the rule', [r('a', 'medium', true), r('b', 'medium', true), r('c', 'low', true)], { tier: 'medium', ruleMatched: 'a' }],
    ['an unknown rule of a lower tier does not matter', [r('risk.high', 'high', true), r('risk.medium', 'medium', 'unknown')], { tier: 'high', ruleMatched: 'risk.high' }],
    ['an unknown rule of the same tier does not matter', [r('a', 'medium', 'unknown'), r('b', 'medium', true)], { tier: 'medium', ruleMatched: 'b' }],
    ['an unknown rule of a higher tier makes it unknown, whichever comes first', [r('risk.medium', 'medium', true), r('risk.high', 'high', 'unknown')], { tier: 'unknown', reason: 'unevaluated', unevaluated: ['risk.high'] }],
    ['an unknown high rule listed first does too', [r('risk.high', 'high', 'unknown'), r('risk.low', 'low', true)], { tier: 'unknown', reason: 'unevaluated', unevaluated: ['risk.high'] }],
    ['no rule matching is unknown, never low', [r('risk.high', 'high', false), r('risk.low', 'low', false)], { tier: 'unknown', reason: 'no-rule-applies' }],
    ['no rule at all is unknown', [], { tier: 'unknown', reason: 'no-rule-applies' }],
    ['no match and a rule that could not be judged is unknown for that reason', [r('risk.high', 'high', 'unknown'), r('risk.low', 'low', false)], { tier: 'unknown', reason: 'unevaluated', unevaluated: ['risk.high'] }],
    ['a rule with a tier the table does not know is ignored', [r('x', 'critical', true), r('risk.low', 'low', true)], { tier: 'low', ruleMatched: 'risk.low' }],
  ] as const)('%s', (_name, rules, expected) => {
    const got = resolveRisk(rules);
    expect(got).toMatchObject(expected);
    if (expected.tier === 'unknown') expect(got.ruleMatched).toBeUndefined();
    else expect(got.reason).toBeUndefined();
  });

  it('lists the tiers lowest first', () => {
    expect(RISK_TIERS).toEqual(['low', 'medium', 'high']);
  });
});

describe('the path a rule matched on', () => {
  const node = (result: Trace['result'], facts: Record<string, unknown>, children?: Trace[]): Trace => ({ node: 'n', result, facts, text: '', ...(children === undefined ? {} : { children }) });
  it('is the first file.path of a node that held in the explanation, and none for a content match', () => {
    const path = (value: unknown) => node(true, { 'file.path': value });
    expect(firstPath(node(true, { files: '3 files' }, [node(true, {}, [path('.github/ci.yml'), path('b.yml')])]))).toBe('.github/ci.yml');
    expect(firstPath(node(true, {}, [node(true, { 'content.ciConfigChanged': true })]))).toBeUndefined();
    expect(firstPath(node(true, {}, [path(42)]))).toBeUndefined();
  });

  it('does not take a path from a node that did not hold', () => {
    expect(firstPath(node(true, {}, [node(false, { 'file.path': 'src/a.ts' }), node(true, { 'file.path': 'b.yml' })]))).toBe('b.yml');
  });
});

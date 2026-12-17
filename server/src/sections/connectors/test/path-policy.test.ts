import type { OwnershipRule } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { matchPathPolicies } from '../domain/path-policy.js';

// F01 T012, Azure DevOps half: which required-reviewer policies a path puts in play. Every matching policy applies.

const rule = (order: number, pattern: string, owners: string[] = ['x'], required = true): OwnershipRule => ({ pattern, owners, source: 'path-policy', order, required });
const orders = (rules: OwnershipRule[], path: string): number[] => matchPathPolicies(rules, path).map((m) => m.order);

describe('matchPathPolicies', () => {
  it('matches a folder filter, however deep, and not a sibling', () => {
    const rules = [rule(0, '/src/Billing/*')];
    expect(orders(rules, 'src/Billing/Invoice.cs')).toEqual([0]);
    expect(orders(rules, 'src/Billing/Deep/er/Invoice.cs')).toEqual([0]);
    expect(orders(rules, 'src/BillingExtras/Invoice.cs')).toEqual([]);
    expect(orders(rules, 'src/Api/Invoice.cs')).toEqual([]);
  });

  it('is case-insensitive, takes a path with or without its leading slash, and an exact file', () => {
    const rules = [rule(0, '/docs/README.md')];
    expect(orders(rules, '/DOCS/readme.md')).toEqual([0]);
    expect(orders(rules, 'docs/README.md')).toEqual([0]);
    expect(orders(rules, 'docs/README.md.bak')).toEqual([]);
  });

  it('treats * as crossing folders and ? as one character, and a filter without a leading slash as rooted', () => {
    expect(orders([rule(0, '*.sql')], 'db/migrations/001.sql')).toEqual([0]);
    expect(orders([rule(0, '/db/m?.sql')], 'db/m1.sql')).toEqual([0]);
    expect(orders([rule(0, '/db/m?.sql')], 'db/m12.sql')).toEqual([]);
    expect(orders([rule(0, 'src/*')], 'src/a.cs')).toEqual([0]);
  });

  it('does not let characters of a filter mean anything but themselves', () => {
    expect(orders([rule(0, '/a+b(1).txt')], 'a+b(1).txt')).toEqual([0]);
    expect(orders([rule(0, '/a.b')], 'axb')).toEqual([]);
  });

  it('applies every matching policy, in policy order, with its owners and whether it is required', () => {
    const rules = [rule(0, '/src/*', ['a']), rule(1, '/src/Billing/*', ['b'], false), rule(2, '/docs/*', ['c'])];
    expect(matchPathPolicies(rules, 'src/Billing/x.cs')).toEqual([
      { order: 0, owners: ['a'], required: true },
      { order: 1, owners: ['b'], required: false },
    ]);
  });

  it('puts a policy in play once when several of its filters match', () => {
    const rules = [rule(0, '/src/*'), rule(0, '*.cs')];
    expect(orders(rules, 'src/a.cs')).toEqual([0]);
  });

  it('removes what an exclusion matches from its own policy only', () => {
    const rules = [rule(0, '/src/*'), rule(0, '!/src/generated/*'), rule(1, '/src/generated/*')];
    expect(orders(rules, 'src/a.cs')).toEqual([0]);
    expect(orders(rules, 'src/generated/g.cs')).toEqual([1]);
  });

  it('applies a policy with no filter to everything', () => {
    expect(orders([rule(0, '*')], 'anything/at/all.txt')).toEqual([0]);
  });

  it('ignores rules from another source and says nothing when none match', () => {
    const codeowners: OwnershipRule = { pattern: '*', owners: ['a'], source: 'codeowners', order: 0, required: false };
    expect(matchPathPolicies([codeowners], 'a.cs')).toEqual([]);
    expect(matchPathPolicies([], 'a.cs')).toEqual([]);
  });
});

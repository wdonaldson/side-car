import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { criteriaOperatorContract } from '@prdash/contracts/kits/criteria';
import type { Criterion } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { FACT_CATALOGUE, OPERATORS, factDefinition, operator, operatorNames, valueProblem } from './internal.js';

// F17 T002 (AC-F17-4.1): the operators, a table per operator. Three-valued: unknown never matches.

const run = (op: string, value: unknown, fact: unknown): unknown => operator(op)?.compile(value)(fact);

interface Case { value: unknown; fact: unknown; expect: boolean }
const TABLE: Record<string, Case[]> = {
  eq: [
    { value: 'github', fact: 'github', expect: true }, { value: 'github', fact: 'ado', expect: false },
    { value: true, fact: true, expect: true }, { value: true, fact: false, expect: false },
    { value: 0, fact: 0, expect: true }, { value: 0, fact: 1, expect: false },
  ],
  in: [{ value: ['github', 'ado'], fact: 'ado', expect: true }, { value: ['github'], fact: 'ado', expect: false }, { value: [1, 2], fact: 2, expect: true }],
  lt: [{ value: 5, fact: 4, expect: true }, { value: 5, fact: 5, expect: false }],
  lte: [{ value: 5, fact: 5, expect: true }, { value: 5, fact: 6, expect: false }],
  gt: [{ value: 0, fact: 1, expect: true }, { value: 1, fact: 1, expect: false }, { value: 1.5, fact: 1.4, expect: false }],
  gte: [{ value: 2, fact: 2, expect: true }, { value: 2, fact: 1, expect: false }],
  between: [{ value: [1, 3], fact: 1, expect: true }, { value: [1, 3], fact: 3, expect: true }, { value: [1, 3], fact: 4, expect: false }],
  containsAny: [
    { value: ['do-not-merge'], fact: ['bug', 'Do-Not-Merge'], expect: true }, { value: ['wip'], fact: ['bug'], expect: false },
    { value: ['Co-Authored-By: Claude'], fact: 'Fix\n\nCo-Authored-By: Claude <noreply@example.com>', expect: true }, { value: ['bug'], fact: ['debug'], expect: false },
  ],
  containsAll: [{ value: ['a', 'b'], fact: ['b', 'a', 'c'], expect: true }, { value: ['a', 'd'], fact: ['a', 'b'], expect: false }, { value: ['x', 'y'], fact: 'xylophone', expect: true }],
  isEmpty: [
    { value: true, fact: '', expect: true }, { value: true, fact: null, expect: true }, { value: true, fact: [], expect: true }, { value: true, fact: ['a'], expect: false },
    { value: false, fact: ['a'], expect: true }, { value: false, fact: 'p-1', expect: true },
  ],
  count: [{ value: { gte: 2 }, fact: ['a', 'b'], expect: true }, { value: { lt: 2 }, fact: ['a', 'b'], expect: false }, { value: { eq: 0 }, fact: [], expect: true }],
  glob: [
    { value: 'docs/**', fact: 'docs/a/b.md', expect: true }, { value: ['**/*.md', 'LICENSE'], fact: 'src/x.md', expect: true },
    { value: 'acme/*', fact: 'acme/api', expect: true }, { value: 'acme/*', fact: 'other/api', expect: false }, { value: '.github/**', fact: '.github/workflows/ci.yml', expect: true },
    { value: 'release/*', fact: 'release/1.2', expect: true }, { value: 'release/*', fact: 'releases/1.2', expect: false },
  ],
};

describe('the operators', () => {
  it('are the twelve the ADR names, each once', () => {
    expect([...operatorNames()].sort()).toEqual(['between', 'containsAll', 'containsAny', 'count', 'eq', 'glob', 'gt', 'gte', 'in', 'isEmpty', 'lt', 'lte']);
    expect(OPERATORS).toHaveLength(12);
  });

  for (const [op, cases] of Object.entries(TABLE)) {
    describe(op, () => {
      it.each(cases)('answers $expect for value $value on $fact', (c) => {
        expect(run(op, c.value, c.fact)).toBe(c.expect);
      });
      it('answers unknown, never true, for an unknown or absent fact', () => {
        const c = cases[0] as Case;
        expect(run(op, c.value, 'unknown')).toBe('unknown');
        expect(run(op, c.value, undefined)).toBe('unknown');
      });
    });
  }

  it('answers unknown for a fact of a type it does not take, never a guess', () => {
    expect(run('gt', 1, 'text')).toBe('unknown');
    expect(run('glob', 'a/*', 3)).toBe('unknown');
    expect(run('count', { gte: 1 }, 'text')).toBe('unknown');
    expect(run('between', [1, 2], true)).toBe('unknown');
  });

  it('refuses a value it cannot take, and says why', () => {
    expect(valueProblem('in', 'github')).toMatch(/list/);
    expect(valueProblem('between', [3, 1])).toMatch(/low first/);
    expect(valueProblem('lt', 'five')).toMatch(/number/);
    expect(valueProblem('containsAny', [])).toMatch(/non-empty/);
    expect(valueProblem('count', { gte: 1, lt: 4 })).toMatch(/one of/);
    expect(valueProblem('isEmpty', 'yes')).toMatch(/true/);
    expect(valueProblem('glob', '')).toMatch(/1 to 256/);
    expect(valueProblem('glob', 'x'.repeat(257))).toMatch(/1 to 256/);
    expect(valueProblem('regex', 'a.*')).toMatch(/not a registered operator/);
  });

  it('has no regular-expression operator, and glob patterns match text, never a path on disk', () => {
    expect(operator('regex')).toBeUndefined();
    expect(operator('matches')).toBeUndefined();
    expect(run('glob', '**/*', '../../etc/passwd')).toBe(true); // a string is a string: nothing is opened
  });

  it('does not hang on a catastrophic pattern: matching costs pattern length times text length, whatever the pattern', () => {
    const start = Date.now();
    expect(run('glob', `${'a*'.repeat(120)}b`, 'a'.repeat(4000))).toBe(false);
    expect(run('glob', `${'*a'.repeat(120)}`, `${'a'.repeat(4000)}b`)).toBe(false);
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('takes an empty glob list as "not chosen yet": it matches nothing and is not unknown', () => {
    expect(operator('glob')?.compile([])('gh:acme/api')).toBe(false);
    expect(operator('glob')?.compile([])('unknown')).toBe('unknown');
  });

  it('refuses a text too long to be a path, rather than scanning it', () => {
    expect(run('glob', '**', 'a'.repeat(5000))).toBe(false);
  });

  it('applies each operator only to fact types of the catalogue it can be used with', () => {
    for (const o of OPERATORS) expect(o.appliesTo.length).toBeGreaterThan(0);
    // every operator the built-in pack uses on a fact applies to that fact's type
    const pack = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../packs/builtin.json', import.meta.url)), 'utf8')) as { criteria: Criterion[] };
    const visit = (n: unknown): void => {
      if (typeof n !== 'object' || n === null) return;
      const r = n as Record<string, unknown>;
      if (typeof r['fact'] === 'string' && typeof r['op'] === 'string') {
        const def = factDefinition(r['fact']);
        const o = operator(r['op']);
        expect(o, `${r['op']} exists`).toBeDefined();
        expect(def, `${r['fact']} is defined`).toBeDefined();
        if (def && o) expect(o.appliesTo, `${r['op']} on ${r['fact']} (${def.type})`).toContain(def.type);
        const v = r['value'];
        const literal = !(typeof v === 'object' && v !== null && !Array.isArray(v));
        if (literal) expect(valueProblem(r['op'], v), `${r['op']} value of ${r['fact']}`).toBeNull();
      }
      Object.values(r).forEach((x) => (Array.isArray(x) ? x.forEach(visit) : visit(x)));
    };
    pack.criteria.forEach((c) => visit(c.when));
  });

  it('is exhaustive over the catalogue: every fact type has an operator that takes it', () => {
    const types = new Set(FACT_CATALOGUE.map((f) => f.type));
    for (const t of types) expect(OPERATORS.some((o) => o.appliesTo.includes(t)), `an operator for ${t}`).toBe(true);
  });
});

for (const [op, cases] of Object.entries(TABLE)) {
  criteriaOperatorContract(op, () => ({ operator: operator(op) as NonNullable<ReturnType<typeof operator>>, cases }));
}

import type { Condition, Criterion, Tri } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { compile, evaluate } from './internal.js';
import { GLOBAL, criterion, rng, snap } from './helpers.js';

// F17 T003 (AC-F17-5.3's engine half): three-valued evaluation, the file quantifiers, and the algebra as property tests.

const run = (when: unknown, facts: Record<string, unknown>): Tri => evaluate(compile(criterion(when), GLOBAL), snap(facts));
const T = { fact: 'isDraft', op: 'eq', value: false };
const Fa = { fact: 'readiness.conflict', op: 'eq', value: false };
const FACTS_TRUE = { isDraft: false, 'readiness.conflict': false };
const FACTS_FALSE = { isDraft: true, 'readiness.conflict': true };

describe('three-valued logic', () => {
  it('all: false beats unknown, unknown beats true', () => {
    expect(run({ all: [T, Fa] }, FACTS_TRUE)).toBe(true);
    expect(run({ all: [T, Fa] }, { isDraft: false, 'readiness.conflict': true })).toBe(false);
    expect(run({ all: [T, Fa] }, { isDraft: false })).toBe('unknown');
    expect(run({ all: [T, Fa] }, { isDraft: true })).toBe(false);
  });

  it('any: true beats unknown, unknown beats false', () => {
    expect(run({ any: [T, Fa] }, FACTS_FALSE)).toBe(false);
    expect(run({ any: [T, Fa] }, { isDraft: false })).toBe(true);
    expect(run({ any: [T, Fa] }, { isDraft: true })).toBe('unknown');
  });

  it('not flips true and false and leaves unknown', () => {
    expect(run({ not: T }, FACTS_TRUE)).toBe(false);
    expect(run({ not: T }, FACTS_FALSE)).toBe(true);
    expect(run({ not: T }, {})).toBe('unknown');
  });

  it('a fact that is absent or unknown is unknown, never a match', () => {
    expect(run(T, {})).toBe('unknown');
    expect(run(T, { isDraft: 'unknown' })).toBe('unknown');
  });
});

describe('file quantifiers', () => {
  const kinds = (...ks: string[]) => ({ files: ks.map((k) => ({ 'file.kind': k, 'file.path': `x/${k}` })) });
  const docs = { fact: 'file.kind', op: 'in', value: ['docs', 'test'] };

  it('anyFile, allFiles and noFile over the files', () => {
    expect(run({ anyFile: docs }, kinds('source', 'docs'))).toBe(true);
    expect(run({ anyFile: docs }, kinds('source'))).toBe(false);
    expect(run({ allFiles: docs }, kinds('docs', 'test'))).toBe(true);
    expect(run({ allFiles: docs }, kinds('docs', 'source'))).toBe(false);
    expect(run({ noFile: docs }, kinds('source'))).toBe(true);
    expect(run({ noFile: docs }, kinds('source', 'docs'))).toBe(false);
  });

  it('a PR with no files is not on a "every file is a doc" rule, and has no file that matches "any" or "none"', () => {
    expect(run({ allFiles: docs }, kinds())).toBe(false);
    expect(run({ anyFile: docs }, kinds())).toBe(false);
    expect(run({ noFile: docs }, kinds())).toBe(true);
  });

  it('the files being unknown makes every quantifier unknown', () => {
    for (const q of ['anyFile', 'allFiles', 'noFile']) expect(run({ [q]: docs }, {})).toBe('unknown');
  });

  it('one file whose kind is unknown keeps allFiles from being true and anyFile from being false', () => {
    const files = { files: [{ 'file.kind': 'docs' }, {}] };
    expect(run({ allFiles: docs }, files)).toBe('unknown');
    expect(run({ anyFile: { fact: 'file.kind', op: 'eq', value: 'source' } }, files)).toBe('unknown');
    expect(run({ allFiles: docs }, { files: [{ 'file.kind': 'source' }, {}] })).toBe(false);
  });

  it('reads a per-file fact from the file, a plain fact from the PR, inside a quantifier', () => {
    const when = { anyFile: { all: [{ fact: 'file.kind', op: 'eq', value: 'source' }, { fact: 'file.path', op: 'glob', value: 'src/**' }] } };
    expect(run(when, { files: [{ 'file.kind': 'source', 'file.path': 'src/a.ts' }] })).toBe(true);
    expect(run(when, { files: [{ 'file.kind': 'source', 'file.path': 'lib/a.ts' }] })).toBe(false);
  });
});

// A random condition tree over four boolean facts, some of which are unknown for a given snapshot.
const FACT_IDS = ['isDraft', 'readiness.conflict', 'readiness.ready', 'approvals.changesRequested'];
function tree(rand: () => number, depth: number): Condition {
  const pick = rand();
  if (depth === 0 || pick < 0.35) return { fact: FACT_IDS[Math.floor(rand() * FACT_IDS.length)] as string, op: 'eq', value: rand() < 0.5 } as Condition;
  if (pick < 0.55) return { not: tree(rand, depth - 1) };
  const n = 2 + Math.floor(rand() * 2);
  const kids = Array.from({ length: n }, () => tree(rand, depth - 1));
  return pick < 0.8 ? { all: kids } : { any: kids };
}
function facts(rand: () => number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const id of FACT_IDS) {
    const r = rand();
    if (r < 0.25) continue; // unknown
    out[id] = r < 0.6;
  }
  return out;
}
const evalC = (c: Condition, f: Record<string, unknown>): Tri => evaluate(compile(criterion(c), GLOBAL), snap(f));

describe('the algebra, as properties over 400 random trees', () => {
  const rand = rng(20261217);
  const cases = Array.from({ length: 400 }, () => ({ c: tree(rand, 3), x: tree(rand, 2), f: facts(rand) }));

  it('not(not c) is c', () => {
    for (const { c, f } of cases) expect(evalC({ not: { not: c } }, f)).toBe(evalC(c, f));
  });

  it('De Morgan holds: not(all(a, b)) is any(not a, not b)', () => {
    for (const { c, x, f } of cases) expect(evalC({ not: { all: [c, x] } }, f)).toBe(evalC({ any: [{ not: c }, { not: x }] }, f));
  });

  it('adding a condition to an all never widens the match', () => {
    for (const { c, x, f } of cases) if (evalC({ all: [c, x] }, f) === true) expect(evalC(c, f)).toBe(true);
  });

  it('adding a condition to an any never narrows the match', () => {
    for (const { c, x, f } of cases) if (evalC(c, f) === true) expect(evalC({ any: [c, x] }, f)).toBe(true);
  });

  it('with no fact known, nothing matches, however the tree is built', () => {
    for (const { c } of cases) expect(evalC(c, {})).not.toBe(true);
  });

  it('is the same on every evaluation of the same snapshot', () => {
    for (const { c, f } of cases) expect(evalC(c, f)).toBe(evalC(c, f));
  });
});

describe('a built-in criterion over a real-looking snapshot', () => {
  it('puts a docs-only PR with passing checks on the fast path rule and leaves a source PR off', () => {
    const rule = criterion(
      { all: [{ fact: 'risk.tier', op: 'eq', value: 'low' }, { fact: 'checks.required', op: 'eq', value: 'passing' }, { allFiles: { fact: 'file.kind', op: 'in', value: ['docs', 'test', 'lockfile'] } }] },
      { id: 'fastpath.default', kind: 'fast-path' },
    ) as Criterion;
    const c = compile(rule, GLOBAL);
    expect(evaluate(c, snap({ 'risk.tier': 'low', 'checks.required': 'passing', files: [{ 'file.kind': 'docs' }, { 'file.kind': 'lockfile' }] }))).toBe(true);
    expect(evaluate(c, snap({ 'risk.tier': 'low', 'checks.required': 'passing', files: [{ 'file.kind': 'source' }] }))).toBe(false);
    expect(evaluate(c, snap({ 'risk.tier': 'low', files: [{ 'file.kind': 'docs' }] }))).toBe('unknown');
  });
});

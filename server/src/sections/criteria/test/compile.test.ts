import { describe, expect, it } from 'vitest';
import { CompileError, compile, createCompiler, evaluate } from './internal.js';
import { GLOBAL, criterion, snap } from './helpers.js';

// F17 T003: the compiler resolves references once, caches by (id, version, scope), and says why it cannot compile.

describe('compile', () => {
  it('resolves a { param } to its default and to a scope override', () => {
    const c = criterion({ fact: 'size.linesChanged', op: 'lte', value: { param: 'maxLines' } }, { params: { maxLines: { type: 'integer', default: 300, min: 1 } } });
    expect(evaluate(compile(c, GLOBAL), snap({ 'size.linesChanged': 300 }))).toBe(true);
    expect(evaluate(compile(c, GLOBAL), snap({ 'size.linesChanged': 301 }))).toBe(false);
    expect(evaluate(compile(c, GLOBAL, { params: { maxLines: 500 } }), snap({ 'size.linesChanged': 301 }))).toBe(true);
  });

  it('refuses a parameter outside its type, range or enum, naming it', () => {
    const c = criterion({ fact: 'size.files', op: 'gt', value: { param: 'n' } }, { params: { n: { type: 'integer', default: 3, min: 1, max: 10 } } });
    expect(() => compile(c, GLOBAL, { params: { n: 0 } })).toThrow(/params\.n.*between 1 and 10/);
    expect(() => compile(c, GLOBAL, { params: { n: 2.5 } })).toThrow(/must be integer/);
    const e = criterion({ fact: 'size.files', op: 'gt', value: { param: 'days' } }, { params: { days: { type: 'integer', default: 3, enum: [1, 2, 3, 5] } } });
    expect(() => compile(e, GLOBAL, { params: { days: 4 } })).toThrow(/one of 1, 2, 3, 5/);
  });

  it('refuses a value that uses a parameter the criterion does not declare', () => {
    expect(() => compile(criterion({ fact: 'size.files', op: 'gt', value: { param: 'nope' } }), GLOBAL)).toThrow(CompileError);
  });

  it('resolves a { setting } from the context, and a setting that does not resolve makes the condition unknown, not false', () => {
    const c = criterion({ fact: 'author.team', op: 'in', value: { setting: 'directory.myTeams' } });
    expect(evaluate(compile(c, GLOBAL, { settings: { 'directory.myTeams': ['platform'] } }), snap({ 'author.team': 'platform' }))).toBe(true);
    expect(evaluate(compile(c, GLOBAL, { settings: { 'directory.myTeams': ['platform'] } }), snap({ 'author.team': 'web' }))).toBe(false);
    expect(evaluate(compile(c, GLOBAL), snap({ 'author.team': 'platform' }))).toBe('unknown');
  });

  it('turns a { duration } into milliseconds, with a business day from the context', () => {
    const c = criterion({ fact: 'wait.onViewer', op: 'gte', value: { duration: { param: 'days' }, unit: 'businessDays' } }, { params: { days: { type: 'integer', default: 3 } } });
    const day = 8 * 3_600_000;
    expect(evaluate(compile(c, GLOBAL), snap({ 'wait.onViewer': 3 * day }))).toBe(true);
    expect(evaluate(compile(c, GLOBAL), snap({ 'wait.onViewer': 3 * day - 1 }))).toBe(false);
    expect(evaluate(compile(c, GLOBAL, { businessDayMs: 6 * 3_600_000 }), snap({ 'wait.onViewer': 3 * 6 * 3_600_000 }))).toBe(true);
    const h = criterion({ fact: 'autoClose.in', op: 'lte', value: { duration: 6, unit: 'hours' } });
    expect(evaluate(compile(h, GLOBAL), snap({ 'autoClose.in': 6 * 3_600_000 }))).toBe(true);
  });

  it('refuses an operator that is not registered and a value the operator refuses', () => {
    expect(() => compile(criterion({ fact: 'platform', op: 'regex', value: 'a.*' }), GLOBAL)).toThrow(/not a registered operator/);
    expect(() => compile(criterion({ fact: 'platform', op: 'in', value: 'github' }), GLOBAL)).toThrow(/list/);
  });

  it('collects every problem before it throws', () => {
    try {
      compile(criterion({ all: [{ fact: 'platform', op: 'regex', value: 1 }, { fact: 'size.files', op: 'between', value: [3, 1] }] }), GLOBAL);
      expect.unreachable();
    } catch (e) {
      expect((e as CompileError).issues.map((i) => i.path)).toEqual(['when.all[0].op', 'when.all[1].value']);
    }
  });

  it('records the facts it reads', () => {
    const c = compile(criterion({ all: [{ fact: 'platform', op: 'eq', value: 'github' }, { anyFile: { fact: 'file.kind', op: 'eq', value: 'docs' } }] }), GLOBAL);
    expect([...c.factsUsed].sort()).toEqual(['file.kind', 'platform']);
  });
});

describe('the compiler cache', () => {
  const c = criterion({ fact: 'platform', op: 'eq', value: 'github' });

  it('returns the same compiled criterion for the same (id, version, scope, references)', () => {
    const compiler = createCompiler();
    expect(compiler.compile(c, GLOBAL)).toBe(compiler.compile(c, GLOBAL));
    expect(compiler.size()).toBe(1);
  });

  it('compiles again for a new version, a new scope, or a changed parameter or setting', () => {
    const compiler = createCompiler();
    const a = compiler.compile(c, GLOBAL);
    expect(compiler.compile({ ...c, version: 2 }, GLOBAL)).not.toBe(a);
    expect(compiler.compile(c, { level: 'repo', key: 'gh:acme/api' })).not.toBe(a);
    expect(compiler.compile(c, GLOBAL, { settings: { 'directory.myTeams': ['x'] } })).not.toBe(a);
    expect(compiler.size()).toBe(4);
    compiler.clear();
    expect(compiler.size()).toBe(0);
  });
});

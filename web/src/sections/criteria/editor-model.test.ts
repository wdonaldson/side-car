import { describe, expect, it } from 'vitest';
import { FACTS } from './criteria-fixtures.js';
import {
  BLANK,
  blanks,
  fits,
  getAt,
  kindOf,
  newTest,
  operatorsFor,
  ownerOf,
  pathKey,
  setAt,
  shapeOf,
  sizeOf,
  startValue,
  withFact,
  withOperator,
  groupFacts,
  canUngroup,
  firstFact,
  limitProblem,
  paramNameProblem,
  paramTypesFor,
  paramUses,
  paramValue,
  parentPath,
  ungrouped,
  unfilled,
  withAdded,
  withGroupKind,
  withoutNode,
  wrapped,
} from './editor-model.js';

// F17 T020: the editor's model. Pure functions; fictional facts.

const fact = (id: string) => {
  const f = FACTS.facts.find((x) => x.id === id);
  if (f === undefined) throw new Error(`no fact ${id}`);
  return f;
};
const ops = FACTS.operators;

describe('operators and value shapes', () => {
  it('offers an operator only when the fact type takes it', () => {
    expect(operatorsFor(fact('size.linesChanged'), ops).map((o) => o.op)).toEqual(['eq', 'in', 'lt', 'lte', 'gt', 'gte', 'between']);
    expect(operatorsFor(fact('labels'), ops).map((o) => o.op)).toEqual(['containsAny', 'containsAll', 'isEmpty', 'count']);
    expect(operatorsFor(fact('reviewers.viewerRequested'), ops).map((o) => o.op)).toEqual(['eq']);
    expect(operatorsFor(undefined, ops)).toEqual([]);
  });

  it('gives each fact and operator the value input of its type', () => {
    expect(shapeOf(fact('reviewers.viewerRequested'), 'eq')).toBe('bool');
    expect(shapeOf(fact('checks.required'), 'eq')).toBe('choice');
    expect(shapeOf(fact('checks.required'), 'in')).toBe('choices');
    expect(shapeOf(fact('size.linesChanged'), 'lte')).toBe('number');
    expect(shapeOf(fact('size.linesChanged'), 'between')).toBe('range');
    expect(shapeOf(fact('wait.onViewer'), 'gte')).toBe('duration');
    expect(shapeOf(fact('labels'), 'containsAny')).toBe('texts');
    expect(shapeOf(fact('labels'), 'count')).toBe('count');
    expect(shapeOf(fact('repo'), 'glob')).toBe('texts');
    expect(shapeOf(fact('labels'), 'isEmpty')).toBe('emptiness');
  });

  it('starts a number as blank, never 0: an unknown stays unknown until a person gives it', () => {
    expect(startValue(fact('size.linesChanged'), 'lte')).toBe(BLANK);
    expect(startValue(fact('reviewers.viewerRequested'), 'eq')).toBe(true);
    expect(startValue(fact('checks.required'), 'eq')).toBe('passing');
    expect(startValue(fact('wait.onViewer'), 'gte')).toEqual({ duration: 1, unit: 'days' });
  });

  it('knows which stored values the form can show', () => {
    expect(fits('number', 50)).toBe(true);
    expect(fits('number', '50')).toBe(false);
    expect(fits('number', { duration: 3, unit: 'days' })).toBe(false);
    expect(fits('duration', { duration: 3, unit: 'days' })).toBe(true);
    expect(fits('count', { gte: 2 })).toBe(true);
    expect(fits('count', { gte: 2, lt: 4 })).toBe(false);
    expect(fits('choices', ['passing'])).toBe(true);
    expect(fits('texts', 'docs/**')).toBe(true);
  });
});

describe('changing a condition', () => {
  const test = { fact: 'size.linesChanged', op: 'lte', value: 50 };

  it('keeps the operator and value when the new fact takes them in the same shape', () => {
    expect(withFact(test, fact('size.linesChanged'), fact('size.linesChanged'), ops)).toEqual(test);
  });

  it('chooses the new fact first operator and a fresh value when the old one does not apply', () => {
    expect(withFact(test, fact('size.linesChanged'), fact('reviewers.viewerRequested'), ops)).toEqual({ fact: 'reviewers.viewerRequested', op: 'eq', value: true });
    expect(withFact(test, fact('size.linesChanged'), fact('labels'), ops)).toEqual({ fact: 'labels', op: 'containsAny', value: [] });
  });

  it('drops a value that the new fact cannot hold', () => {
    const was = { fact: 'checks.required', op: 'eq', value: 'failing' };
    expect(withFact(was, fact('checks.required'), fact('ai.highestSeverity'), ops)).toEqual({ fact: 'ai.highestSeverity', op: 'eq', value: 'high' });
  });

  it('keeps the value when only the operator changes within a shape, else starts afresh', () => {
    expect(withOperator(test, fact('size.linesChanged'), 'gte')).toEqual({ fact: 'size.linesChanged', op: 'gte', value: 50 });
    expect(withOperator(test, fact('size.linesChanged'), 'between')).toEqual({ fact: 'size.linesChanged', op: 'between', value: [BLANK, BLANK] });
  });

  it('makes a new condition from a fact', () => {
    expect(newTest(fact('size.linesChanged'), ops)).toEqual({ fact: 'size.linesChanged', op: 'eq', value: BLANK });
  });
});

describe('the tree', () => {
  const tree = { all: [{ fact: 'a', op: 'eq', value: 1 }, { any: [{ fact: 'b', op: 'eq', value: 2 }, { not: { fact: 'c', op: 'eq', value: 3 } }] }, { anyFile: { fact: 'file.path', op: 'glob', value: ['x'] } }] };

  it('tells each node what it is', () => {
    expect(kindOf(tree)).toBe('all');
    expect(kindOf(tree.all[1])).toBe('any');
    expect(kindOf(tree.all[2])).toBe('anyFile');
    expect(kindOf(tree.all[0])).toBe('test');
    expect(kindOf({ weird: 1 })).toBe('other');
  });

  it('reads and replaces a node by its path without touching the original', () => {
    expect(getAt(tree, ['all', 1, 'any', 1, 'not'])).toEqual({ fact: 'c', op: 'eq', value: 3 });
    const next = setAt(tree, ['all', 0], { fact: 'a', op: 'eq', value: 9 }) as typeof tree;
    expect(next.all[0]).toEqual({ fact: 'a', op: 'eq', value: 9 });
    expect(tree.all[0]).toEqual({ fact: 'a', op: 'eq', value: 1 });
    expect(next.all[1]).toBe(tree.all[1]);
  });

  it('counts nodes and depth the way the service does', () => {
    expect(sizeOf(tree)).toEqual({ nodes: 8, depth: 4 });
  });

  it('writes a path the way an issue names it, and finds the condition an issue belongs to', () => {
    expect(pathKey(['all', 1, 'any', 0])).toBe('when.all[1].any[0]');
    expect(ownerOf('when.all[1].any[0].value', tree)).toEqual(['all', 1, 'any', 0]);
    expect(ownerOf('when.all[1]', tree)).toEqual(['all', 1]);
    expect(ownerOf('label', tree)).toBeUndefined();
    expect(ownerOf('then.section', tree)).toBeUndefined();
  });

  it('does not mistake when.all[1] for a prefix of when.all[10]', () => {
    const wide = { all: Array.from({ length: 11 }, (_, i) => ({ fact: 'a', op: 'eq', value: i })) };
    expect(ownerOf('when.all[10].value', wide)).toEqual(['all', 10]);
  });

  it('finds the conditions still blank', () => {
    const t = { all: [{ fact: 'a', op: 'lte', value: BLANK }, { fact: 'b', op: 'between', value: [1, BLANK] }, { fact: 'c', op: 'eq', value: 1 }] };
    expect(blanks(t)).toEqual([['all', 0], ['all', 1]]);
  });
});

describe('the picker groups', () => {
  it('groups facts by their topic, plain ones together', () => {
    const groups = groupFacts(FACTS.facts);
    expect(groups.map((g) => g.group)).toEqual(['pr', 'size', 'checks', 'reviewers', 'wait', 'workItem', 'ai', 'file']);
    expect(groups[0]?.facts.map((f) => f.id)).toEqual(['platform', 'labels', 'repo']);
  });
});

describe('changing the structure', () => {
  const a = { fact: 'a', op: 'eq', value: 1 };
  const b = { fact: 'b', op: 'eq', value: 2 };
  const c = { fact: 'c', op: 'eq', value: 3 };

  it('finds the node that holds another', () => {
    expect(parentPath(['all', 1, 'any', 0])).toEqual(['all', 1]);
    expect(parentPath(['all', 1, 'not'])).toEqual(['all', 1]);
    expect(parentPath([])).toEqual([]);
  });

  it('adds a condition to a group, and wraps anything else in an all first', () => {
    expect(withAdded({ all: [a] }, [], b)).toEqual({ all: [a, b] });
    expect(withAdded(a, [], b)).toEqual({ all: [a, b] });
    expect(withAdded({ all: [a, { any: [b] }] }, ['all', 1], c)).toEqual({ all: [a, { any: [b, c] }] });
  });

  it('removes a node, and a group that would be left empty goes with it', () => {
    expect(withoutNode({ all: [a, b] }, ['all', 0])).toEqual({ all: [b] });
    expect(withoutNode({ all: [a, { any: [b] }] }, ['all', 1, 'any', 0])).toEqual({ all: [a] });
    expect(withoutNode({ all: [a, { not: b }] }, ['all', 1, 'not'])).toEqual({ all: [a] });
  });

  it('never leaves a criterion with no condition', () => {
    expect(withoutNode({ all: [a] }, ['all', 0])).toBeUndefined();
    expect(withoutNode(a, [])).toBeUndefined();
    expect(withoutNode({ not: a }, ['not'])).toBeUndefined();
  });

  it('wraps in not, all or any, and takes a node out of a wrapper again', () => {
    expect(wrapped({ all: [a, b] }, ['all', 0], 'not')).toEqual({ all: [{ not: a }, b] });
    expect(wrapped(a, [], 'any')).toEqual({ any: [a] });
    const t = { all: [{ not: a }, { any: [b] }, { all: [b, c] }] };
    expect(canUngroup(t, ['all', 0])).toBe(true);
    expect(canUngroup(t, ['all', 1])).toBe(true);
    expect(canUngroup(t, ['all', 2])).toBe(false);
    expect(ungrouped(t, ['all', 0])).toEqual({ all: [a, { any: [b] }, { all: [b, c] }] });
  });

  it('turns an all into an any with the same children', () => {
    expect(withGroupKind({ all: [a, b] }, [], 'any')).toEqual({ any: [a, b] });
    expect(withGroupKind({ all: [a, { all: [b, c] }] }, ['all', 1], 'any')).toEqual({ all: [a, { any: [b, c] }] });
    expect(withGroupKind(a, [], 'any')).toEqual(a);
  });

  it('stops growing at the limits the service enforces', () => {
    let deep: unknown = a;
    for (let i = 0; i < 7; i++) deep = { not: deep };
    expect(limitProblem(deep)).toBeUndefined(); // 8 deep
    expect(limitProblem({ not: deep })).toMatch(/nest 8 deep/);
    expect(limitProblem({ all: Array.from({ length: 63 }, () => a) })).toBeUndefined(); // 64 nodes
    expect(limitProblem({ all: Array.from({ length: 64 }, () => a) })).toMatch(/64 conditions/);
  });

  it('starts a new condition on a fact a source fills, outside or inside a file condition', () => {
    expect(firstFact(FACTS.facts, false)?.id).toBe('platform');
    expect(firstFact(FACTS.facts, true)?.id).toBe('file.path');
    expect(firstFact([], true)).toBeUndefined();
  });
});

describe('parameters', () => {
  it('finds each condition that reads a parameter, as a value or as the amount of a duration', () => {
    const t = { all: [{ fact: 'size.linesChanged', op: 'lte', value: { param: 'cap' } }, { fact: 'wait.onViewer', op: 'gte', value: { duration: { param: 'days' }, unit: 'days' } }, { fact: 'repo', op: 'glob', value: { param: 'cap' } }] };
    const uses = paramUses(t);
    expect([...uses.keys()].sort()).toEqual(['cap', 'days']);
    expect(uses.get('cap')).toEqual([['all', 0], ['all', 2]]);
  });

  it('says which parameter types a value can be taken from', () => {
    expect(paramTypesFor('number')).toEqual(['integer', 'number']);
    expect(paramTypesFor('duration')).toEqual(['integer', 'number']);
    expect(paramTypesFor('texts')).toEqual(['string[]']);
    expect(paramTypesFor('bool')).toEqual(['boolean']);
    expect(paramTypesFor('range')).toEqual([]);
  });

  it('writes a parameter value, keeping a duration\'s unit', () => {
    expect(paramValue('number', 'cap', 5)).toEqual({ param: 'cap' });
    expect(paramValue('duration', 'days', { duration: 2, unit: 'businessDays' })).toEqual({ duration: { param: 'days' }, unit: 'businessDays' });
    expect(paramValue('duration', 'days', undefined)).toEqual({ duration: { param: 'days' }, unit: 'days' });
  });

  it('checks a new name', () => {
    expect(paramNameProblem('maxDays', [])).toBeUndefined();
    expect(paramNameProblem('2days', [])).toMatch(/letters and digits/);
    expect(paramNameProblem('max days', [])).toMatch(/letters and digits/);
    expect(paramNameProblem('cap', ['cap'])).toMatch(/already/);
  });

  it('counts a blank default or limit as unfilled', () => {
    expect(unfilled({ when: { fact: 'a', op: 'eq', value: 1 }, params: { cap: { type: 'integer', default: BLANK } } })).toEqual({ conditions: [], params: ['cap'] });
    expect(unfilled({ when: { fact: 'a', op: 'eq', value: BLANK }, params: { cap: { type: 'integer', default: 3 } } })).toEqual({ conditions: [[]], params: [] });
  });
});

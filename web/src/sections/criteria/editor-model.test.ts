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

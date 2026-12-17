import type { QueueItem } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { equalValue, sameItem } from './QueueCard.js';

// Rows compare by value (AC-F02-5.1): each read makes new objects, and after a sync most PRs are unchanged.
const item = (over: Partial<QueueItem> = {}): QueueItem =>
  ({
    prKey: 'k', source: 'github', org: 'contoso', repo: 'contoso/web', number: 7, title: 'T', url: 'https://github.com/contoso/web/pull/7',
    author: { kind: 'human', name: 'Ana R.' }, waitHours: 3, p75Hours: 24, p75From: 'team', size: { added: 1, deleted: 0, files: 1, budget: 500 },
    risk: 'low', riskFrom: 'default', ai: { state: 'none' }, checks: 'pass', approvals: { have: 0, need: 1 }, openThreads: 0, conflict: false,
    newCommits: 0, repliesWaiting: 0, score: 10, factors: [{ label: 'a', points: 10 }], ...over,
  }) as QueueItem;

describe('sameItem', () => {
  it('@AC-F02-5.1 is the same row for the same PR read again, as new objects', () => {
    expect(sameItem({ item: item() }, { item: item() })).toBe(true);
    const one = item();
    expect(sameItem({ item: one }, { item: one })).toBe(true);
  });

  it('@AC-F02-5.1 is a different row when anything a row shows changed', () => {
    expect(sameItem({ item: item() }, { item: item({ score: 11 }) })).toBe(false);
    expect(sameItem({ item: item() }, { item: item({ waitHours: 4 }) })).toBe(false);
    expect(sameItem({ item: item() }, { item: item({ ai: { state: 'not-run' } }) })).toBe(false);
    expect(sameItem({ item: item() }, { item: item({ openThreads: 1 }) })).toBe(false);
  });
});

describe('equalValue', () => {
  it('@AC-F02-5.1 compares objects, arrays and scalars by value, and notices every kind of difference', () => {
    expect(equalValue({ a: [1, { b: 'x' }] }, { a: [1, { b: 'x' }] })).toBe(true);
    expect(equalValue({ a: 1 }, { a: 2 })).toBe(false);
    expect(equalValue({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(equalValue({ a: undefined }, { b: undefined })).toBe(false);
    expect(equalValue([1, 2], [1, 2, 3])).toBe(false);
    expect(equalValue([], {})).toBe(false);
    expect(equalValue(null, {})).toBe(false);
    expect(equalValue('a', 'a')).toBe(true);
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Criterion, Trace } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { compile, evaluate, explain } from './internal.js';
import { GLOBAL, criterion, snap } from './helpers.js';

// F17 T004 (AC-F17-2.1): the explanation of one criterion for one PR: each condition, the PR's value, pass, fail or unknown, and why.

const trace = (when: unknown, facts: Record<string, unknown>, over: Record<string, unknown> = {}, ctx = {}): Trace => explain(compile(criterion(when, over), GLOBAL), snap(facts), ctx);
const texts = (t: Trace): string[] => [t.text, ...(t.children ?? []).flatMap(texts)];

describe('a condition', () => {
  it('says the fact, the test, the PR value and the answer', () => {
    expect(trace({ fact: 'size.linesChanged', op: 'lte', value: 300 }, { 'size.linesChanged': 240 })).toEqual({
      node: 'when', result: true, facts: { 'size.linesChanged': 240 }, text: 'Changed lines is at most 300 (it is 240)',
    });
    expect(trace({ fact: 'size.linesChanged', op: 'lte', value: 300 }, { 'size.linesChanged': 340 }).result).toBe(false);
  });

  it('shows a duration as time and a ratio as a number', () => {
    expect(trace({ fact: 'wait.vsTeamP75', op: 'gt', value: 1 }, { 'wait.vsTeamP75': 1.456 }).text).toBe('Wait against team p75 is above 1 (it is 1.46)');
    expect(trace({ fact: 'wait.onViewer', op: 'gte', value: { duration: 3, unit: 'businessDays' } }, { 'wait.onViewer': 30 * 3_600_000 }).text).toBe('Waiting on you is at least 24 hours (it is 30 hours)');
  });

  it('shows the resolved value of a parameter and of a list', () => {
    const t = trace({ fact: 'labels', op: 'containsAny', value: { param: 'l' } }, { labels: ['bug', 'do-not-merge'] }, { params: { l: { type: 'string[]', default: ['do-not-merge', 'wip'] } } });
    expect(t.text).toBe('Labels has any of do-not-merge, wip (it is bug, do-not-merge)');
  });
});

describe('unknown says why', () => {
  it('a fact the PR does not have, a fact the platform lacks, a fact nothing fills yet, and a setting with no value', () => {
    expect(trace({ fact: 'wait.vsTeamP75', op: 'gt', value: 1 }, {}).text).toBe('Wait against team p75 is above 1: unknown, wait against team p75 is not known for this PR');
    expect(trace({ fact: 'workItem.priority', op: 'lte', value: 2 }, { platform: 'github' }).text).toMatch(/GitHub does not have work item priority/);
    expect(trace({ fact: 'ai.state', op: 'eq', value: 'none' }, {}, {}, { unavailable: new Set(['ai.state']) }).text).toMatch(/ai state is not available yet/);
    expect(trace({ fact: 'author.team', op: 'in', value: { setting: 'directory.myTeams' } }, { 'author.team': 'x' }).text).toMatch(/the setting directory\.myTeams has no value yet/);
  });
});

describe('the shape of the tree', () => {
  const a = { fact: 'isDraft', op: 'eq', value: false };
  const b = { fact: 'readiness.conflict', op: 'eq', value: false };

  it('all lists every child and how many hold', () => {
    const t = trace({ all: [a, b] }, { isDraft: false, 'readiness.conflict': true });
    expect(t.result).toBe(false);
    expect(t.text).toBe('Not every condition holds (1 of 2)');
    expect(t.children?.map((c) => c.result)).toEqual([true, false]);
    expect(t.facts).toEqual({ isDraft: false, 'readiness.conflict': true });
  });

  it('any shows only the first child that holds, and every child when none does', () => {
    const t = trace({ any: [a, b] }, { isDraft: true, 'readiness.conflict': false });
    expect(t.result).toBe(true);
    expect(t.children).toHaveLength(1);
    expect(t.children?.[0]?.node).toBe('when.any[1]');
    const none = trace({ any: [a, b] }, { isDraft: true, 'readiness.conflict': true });
    expect(none.text).toBe('None of the 2 conditions holds');
    expect(none.children).toHaveLength(2);
  });

  it('not shows its child', () => {
    const t = trace({ not: a }, { isDraft: false });
    expect(t.result).toBe(false);
    expect(t.children?.[0]?.result).toBe(true);
    expect(trace({ not: a }, {}).result).toBe('unknown');
  });

  it('a file quantifier counts the files and shows the file that decided it', () => {
    const docs = { fact: 'file.kind', op: 'in', value: ['docs', 'test'] };
    const files = [{ 'file.kind': 'docs', 'file.path': 'a.md' }, { 'file.kind': 'source', 'file.path': 'b.ts' }, { 'file.kind': 'test', 'file.path': 'c.ts' }];
    const all = trace({ allFiles: docs }, { files });
    expect(all.result).toBe(false);
    expect(all.text).toBe('Every changed file matches (2 of 3 files)');
    expect(all.children?.[0]?.text).toBe('File kind is one of docs, test (it is source)');
    const any = trace({ anyFile: { fact: 'file.kind', op: 'eq', value: 'source' } }, { files });
    expect(any.result).toBe(true);
    expect(any.children).toHaveLength(1);
    expect(trace({ noFile: { fact: 'file.kind', op: 'eq', value: 'source' } }, { files }).children?.[0]?.result).toBe(true);
    expect(trace({ allFiles: docs }, {}).text).toMatch(/changed files are not known/);
  });

  it('agrees with the evaluator on the result, for the same snapshot', () => {
    const c = compile(criterion({ all: [a, { any: [b, { not: a }] }] }), GLOBAL);
    for (const f of [{}, { isDraft: false }, { isDraft: false, 'readiness.conflict': true }, { isDraft: true, 'readiness.conflict': false }]) {
      expect(explain(c, snap(f)).result).toBe(evaluate(c, snap(f)));
    }
  });
});

describe('explanations of the built-in criteria', () => {
  const builtin = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../packs/builtin.json', import.meta.url)), 'utf8')) as { criteria: Criterion[] };
  const golden = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/explanations.json', import.meta.url)), 'utf8')) as Record<string, Trace>;
  const pr = {
    platform: 'github', isDraft: false, 'size.overBudget': false, 'size.linesChanged': 120, 'checks.required': 'passing', 'risk.tier': 'low', 'author.type': 'human', 'wait.vsTeamP75': 1.4,
    'readiness.ready': true, 'readiness.conflict': false, 'fastPath.eligible': true, 'reviewers.viewerRequested': true, 'approvals.viewerApprovalStale': false,
    files: [{ 'file.kind': 'docs', 'file.path': 'docs/a.md' }, { 'file.kind': 'lockfile', 'file.path': 'package-lock.json' }],
  };
  const ids = ['view.waiting-on-me', 'view.past-p75-wait', 'view.ready-to-merge', 'view.over-size-budget', 'fastpath.default', 'risk.low', 'urgency.waiting-on-you', 'autoreview.low-risk-fast-path'];

  it.each(ids)('%s explains the same way as the recorded explanation', (id) => {
    const c = builtin.criteria.find((x) => x.id === id) as Criterion;
    expect(JSON.parse(JSON.stringify(explain(compile(c, GLOBAL), snap(pr))))).toEqual(golden[id]);
  });

  it('holds no markup and no object dump: every line is plain text from labels and values', () => {
    for (const id of ids) {
      const c = builtin.criteria.find((x) => x.id === id) as Criterion;
      for (const line of texts(explain(compile(c, GLOBAL), snap(pr)))) expect(line).not.toMatch(/[<>{}]|\[object/);
    }
  });
});

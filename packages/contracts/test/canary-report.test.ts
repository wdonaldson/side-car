import { describe, expect, it } from 'vitest';
import { canaryReportProblems } from '../src/kit-support.js';

// The engine kit's canary checks, run against reports a bad engine could return (AC-F00-2.3: the kit must be able to fail).
const token = `ghp_${'a1B2'.repeat(9)}`;

describe('canaryReportProblems', () => {
  it('accepts a passing report, a failing one with a failed check, and an empty one', () => {
    expect(canaryReportProblems({ passed: true, checks: [{ name: 'a', passed: true, detail: 'ok' }] })).toEqual([]);
    expect(canaryReportProblems({ passed: false, checks: [{ name: 'a', passed: true, detail: '' }, { name: 'b', passed: false, detail: 'read outside' }] })).toEqual([]);
    expect(canaryReportProblems({ passed: true, checks: [] })).toEqual([]);
  });

  it('rejects a report that passes with a failed check, or fails with none', () => {
    expect(canaryReportProblems({ passed: true, checks: [{ name: 'a', passed: false, detail: 'x' }] })).toEqual(['`passed` must equal "every check passed"']);
    expect(canaryReportProblems({ passed: false, checks: [{ name: 'a', passed: true, detail: 'x' }] })).toEqual(['`passed` must equal "every check passed"']);
  });

  it('rejects malformed reports', () => {
    expect(canaryReportProblems({ passed: 'yes', checks: [] })).toEqual(['`passed` must be a boolean']);
    expect(canaryReportProblems({ passed: true })).toEqual(['`checks` must be an array']);
    expect(canaryReportProblems({ passed: true, checks: [{ name: '', passed: true, detail: 'x' }] })).toEqual(['check 0 has no name']);
    expect(canaryReportProblems({ passed: true, checks: [{ name: 'a', passed: true, detail: 3 }] })).toEqual(['check 0 (a): `detail` must be a string']);
    expect(canaryReportProblems({ passed: true, checks: [{ name: 'a', passed: true, detail: 'x' }, { name: 'a', passed: true, detail: 'y' }] })).toEqual(['check names must be unique']);
  });

  it('rejects a detail that holds a token-shaped value', () => {
    expect(canaryReportProblems({ passed: true, checks: [{ name: 'env', passed: true, detail: `saw ${token}` }] })).toEqual(['check 0 (env): detail holds a token-shaped value']);
  });
});

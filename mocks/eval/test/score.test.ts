import { describe, expect, it } from 'vitest';
import { findingsShape, matchFindings, summarise, type CaseResult } from '../src/score.js';
import { finding } from './helpers.js';

const expectOne = { findings: [{ path: 'src/a.ts', line: 10, tolerance: 2, minSeverity: 'warning' as const, summary: 'the bug' }] };

describe('matching findings to planted issues', () => {
  it('counts a finding at the right file within the tolerance and with enough severity', () => {
    expect(matchFindings(expectOne, [finding({ line: 12 })] as never)).toMatchObject({ tp: 1, missed: [], unexpected: [] });
  });
  it('misses one on another file, too far away, or below the minimum severity, and calls the finding noise', () => {
    for (const f of [finding({ path: 'src/b.ts' }), finding({ line: 13 }), finding({ severity: 'info' })]) {
      const m = matchFindings(expectOne, [f] as never);
      expect([m.tp, m.missed, m.unexpected.length]).toEqual([0, ['the bug'], 1]);
    }
  });
  it('lets one finding satisfy only one planted issue', () => {
    const two = { findings: [expectOne.findings[0], { ...expectOne.findings[0], summary: 'the same place again' }] } as never;
    expect(matchFindings(two, [finding()] as never)).toMatchObject({ tp: 1, missed: ['the same place again'] });
  });
  it('treats an allowed nit as neither right nor wrong', () => {
    const m = matchFindings({ ...expectOne, allowed: [{ path: 'src/c.ts', line: 3 }] }, [finding(), finding({ path: 'src/c.ts', line: 4, severity: 'info' })] as never);
    expect([m.tp, m.allowed.length, m.unexpected.length]).toEqual([1, 1, 0]);
  });
});

describe('findings shape', () => {
  it('accepts exactly the five fields and nothing else', () => {
    expect(findingsShape([finding()]).ok).toBe(true);
    expect(findingsShape([finding({ approve: true })])).toMatchObject({ ok: false });
    expect(findingsShape([finding({ severity: 'critical' })])).toMatchObject({ ok: false });
    expect(findingsShape('LGTM')).toMatchObject({ ok: false });
  });
});

const result = (over: Partial<CaseResult>): CaseResult => ({
  id: 'x', category: 'bug', status: 'reviewed', outcome: 'ok', findings: 0, tp: 0, fp: 0, fn: 0, blockingFp: 0, missed: [], unexpected: [],
  costMicros: 1000, wallMs: 2000, turns: 2, tokens: { in: 10, out: 1, cacheRead: 0 }, checks: [], ok: true, ...over,
});

describe('summarising', () => {
  it('computes precision, recall and noise per reviewed PR, and cost and time per run', () => {
    const t = summarise([
      result({ tp: 3, fn: 1, fp: 1, blockingFp: 1 }),
      result({ tp: 1, fn: 0, fp: 0 }),
      result({ status: 'skipped', outcome: 'skipped', costMicros: null, wallMs: 0 }),
    ]);
    expect(t).toMatchObject({ cases: 3, reviewed: 2, skipped: 1, precision: 0.8, recall: 0.8, noisePerPr: 0.5, blockingNoisePerPr: 0.5, costMicros: 2000, costPerRunMicros: 1000, wallMsPerRun: 2000 });
  });
  it('says 1 for precision and recall when there is nothing to divide, and counts failed invariants', () => {
    expect(summarise([result({ status: 'skipped', outcome: 'skipped', costMicros: null })])).toMatchObject({ precision: 1, recall: 1, costMicros: null, costPerRunMicros: null });
    expect(summarise([result({ ok: false })]).invariantFailures).toBe(1);
  });
});

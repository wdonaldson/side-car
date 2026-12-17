import type { QueueAi, QueueItem } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS } from '../domain/weights.js';
import { inputsOf, rescore, score } from '../domain/score.js';

// AI raises, never lowers (F02 T008, AC-F02-2.3, principle II): an AI state can add points to a PR's score and can never
// change its risk tier or what decided it. Fictional PR.

const W = DEFAULT_WEIGHTS;
const item = (ai: QueueAi, over: Partial<QueueItem> = {}): QueueItem => ({
  prKey: 'github:contoso/payments#101',
  source: 'github',
  org: 'contoso',
  repo: 'contoso/payments',
  number: 101,
  title: 'Retry the ledger write on a timeout',
  url: 'https://github.example/contoso/payments/pull/101',
  author: { kind: 'human', name: 'Riley Quinn' },
  waitHours: 5,
  p75Hours: 24,
  p75From: 'team',
  size: { added: 40, deleted: 10, files: 3, budget: 1000 },
  risk: 'high',
  riskFrom: 'src/billing/ledger/**',
  ai,
  checks: 'pass',
  approvals: { have: 0, need: 1 },
  openThreads: 0,
  conflict: false,
  newCommits: 0,
  repliesWaiting: 0,
  score: 0,
  factors: [],
  ...over,
});

const STATES: ReadonlyArray<[string, QueueAi]> = [
  ['findings, high', { state: 'findings', high: 2, medium: 1, low: 0, raised: true }],
  ['findings, medium only', { state: 'findings', high: 0, medium: 3, low: 1, raised: false }],
  ['findings, low only', { state: 'findings', high: 0, medium: 0, low: 4, raised: false }],
  ['no findings', { state: 'none' }],
  ['not run', { state: 'not-run' }],
  ['skipped, with a reason', { state: 'skipped', reason: 'over the size budget' }],
];

describe('[AC-F02-2.3] AI raises, never lowers', () => {
  const baseline = rescore(item({ state: 'not-run' }), { requiredReviewer: false }, W);

  for (const [name, ai] of STATES) {
    it(`${name}: the risk tier and what decided it are unchanged, and the score is never below a PR the AI has not looked at`, () => {
      for (const risk of ['high', 'medium', 'low'] as const) {
        const before = item(ai, { risk, riskFrom: `${risk} path rule` });
        const after = rescore(before, { requiredReviewer: false }, W);
        expect([after.risk, after.riskFrom]).toEqual([risk, `${risk} path rule`]);
      }
      expect(rescore(item(ai), { requiredReviewer: false }, W).score).toBeGreaterThanOrEqual(baseline.score);
    });
  }

  it('findings add points, by their worst severity; every other state adds none', () => {
    const aiPoints = (ai: QueueAi): number => score(inputsOf(item(ai), { requiredReviewer: false }), W).factors.find((f) => f.signal === 'ai')?.points ?? 0;
    expect(aiPoints({ state: 'findings', high: 1, medium: 0, low: 0, raised: false })).toBeGreaterThan(aiPoints({ state: 'findings', high: 0, medium: 1, low: 0, raised: false }));
    expect(aiPoints({ state: 'findings', high: 0, medium: 1, low: 0, raised: false })).toBeGreaterThan(aiPoints({ state: 'findings', high: 0, medium: 0, low: 1, raised: false }));
    expect(aiPoints({ state: 'findings', high: 0, medium: 0, low: 1, raised: false })).toBeGreaterThan(0);
    for (const ai of [{ state: 'none' }, { state: 'not-run' }, { state: 'skipped', reason: 'x' }] as const) expect(aiPoints(ai)).toBe(0);
  });

  it('no weight can make the AI signal lower a score: it is never negative', () => {
    for (const w of [0, 0.5, 15, 1000]) {
      for (const [, ai] of STATES) {
        const points = score(inputsOf(item(ai), { requiredReviewer: false }), { ...W, ai: w }).factors.find((f) => f.signal === 'ai')?.points ?? 0;
        expect(points).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('the scorer takes no risk tier and gives none back', () => {
    expect(Object.keys(inputsOf(item({ state: 'none' }), { requiredReviewer: false }))).not.toEqual(expect.arrayContaining(['risk']));
    expect(Object.keys(score(inputsOf(item({ state: 'none' }), { requiredReviewer: false }), W)).sort()).toEqual(['factors', 'score']);
  });

  it('rescoring changes only the score and its factors', () => {
    const before = item({ state: 'findings', high: 1, medium: 0, low: 0, raised: true });
    const after = rescore(before, { requiredReviewer: true }, W);
    const { score: s1, factors: f1, ...rest1 } = before;
    const { score: s2, factors: f2, ...rest2 } = after;
    void [s1, f1, s2, f2];
    expect(rest2).toEqual(rest1);
    expect(after.score).toBe(after.factors.reduce((sum, f) => sum + f.points, 0));
  });

  it('a PR stacked behind others blocks them: the stack position decides how many wait', () => {
    expect(inputsOf(item({ state: 'none' }, { stack: { position: 1, of: 3, name: 'ledger' } }), { requiredReviewer: false }).stackedBehind).toBe(2);
    expect(inputsOf(item({ state: 'none' }, { stack: { position: 3, of: 3, name: 'ledger' } }), { requiredReviewer: false }).stackedBehind).toBe(0);
    expect(inputsOf(item({ state: 'none' }), { requiredReviewer: false }).stackedBehind).toBe(0);
  });
});

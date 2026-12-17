// The criteria benchmark (F17 T007, AC-F17-5.3): every criterion of the built-in pack over 500 synthetic PRs on both platforms,
// compiled once and snapshots preloaded (what a sync's re-evaluation costs), the median of 20 runs. `scripts/bench-criteria.ts`
// prints the report and fails the build above `CEILING_MS`.
//
// The ceiling: AC-F17-5.3 allows 50 ms on a 2020-era laptop. CI machines vary, so the build fails above a fraction of that, set
// from a measured baseline with at least three times headroom (see the baseline in plan.md's risk table). A regression of the
// kind that matters (a recompile per PR, a quadratic walk) moves the median by an order of magnitude, far past this line.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Criterion } from '@prdash/contracts';
import { FACT_CATALOGUE } from '../domain/catalogue.js';
import { createCriteriaEngine } from '../domain/engine.js';
import { measure, type Measurement } from './harness.js';
import { syntheticSnapshots } from './synthetic.js';

export const BUDGET_MS = 50;
export const CEILING_MS = 12;

export interface BenchReport extends Measurement {
  prs: number;
  criteria: number;
  evaluations: number;
  /** One compile of every criterion, cold, for the record: this is paid once per (id, version, scope), not per PR. */
  compileMs: number;
  matched: number;
  ceilingMs: number;
  budgetMs: number;
  ok: boolean;
}

export function builtinCriteria(): Criterion[] {
  const file = fileURLToPath(new URL('../../../../../packs/builtin.json', import.meta.url));
  return (JSON.parse(readFileSync(file, 'utf8')) as { criteria: Criterion[] }).criteria;
}

export function runBenchmark(opts: { prs?: number; runs?: number; criteria?: Criterion[]; ceilingMs?: number } = {}): BenchReport {
  const { prs = 500, runs = 20, criteria = builtinCriteria(), ceilingMs = CEILING_MS } = opts;
  const scope = { level: 'global', key: 'global' } as const;
  const engine = createCriteriaEngine({ criteria: () => criteria.map((c) => ({ ...c, enabled: true })) });
  const snapshots = syntheticSnapshots(prs, FACT_CATALOGUE);

  const t0 = performance.now();
  const prepared = engine.prepare(scope);
  const compileMs = performance.now() - t0;
  if (prepared.length === 0) throw new Error('nothing to benchmark: no criterion compiled');

  let matched = 0;
  const m = measure(() => {
    let n = 0;
    for (const s of snapshots) for (const p of prepared) if (p.criterion.eval(s) === true) n++;
    matched = n;
  }, { runs });
  return { ...m, prs, criteria: prepared.length, evaluations: prs * prepared.length, compileMs: Number(compileMs.toFixed(2)), matched, ceilingMs, budgetMs: BUDGET_MS, ok: m.medianMs <= ceilingMs };
}

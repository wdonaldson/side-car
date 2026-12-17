/**
 * bench:criteria (F17 T007, AC-F17-5.3). Runs every built-in criterion over 500 synthetic PRs, prints the report as JSON, and
 * exits 1 when the median of the runs is above the ceiling (a fraction of the 50 ms the spec allows). The measuring is in
 * server/src/sections/criteria/bench; this is the thin command around it.
 */
import { pathToFileURL, fileURLToPath } from 'node:url';

// A dynamic import: the scripts project does not compile the server's sources, tsx runs them.
const run = pathToFileURL(fileURLToPath(new URL('../server/src/sections/criteria/bench/run.ts', import.meta.url))).href;
const { runBenchmark } = (await import(run)) as { runBenchmark: () => { ok: boolean; medianMs: number; ceilingMs: number; budgetMs: number } };

const report = runBenchmark();
console.log(JSON.stringify(report, null, 2));
if (!report.ok) {
  console.error(`bench:criteria: the median is ${report.medianMs.toFixed(2)} ms, above the ceiling of ${report.ceilingMs} ms (the budget is ${report.budgetMs} ms). Fix: find what now costs time per PR (a recompile, a walk per fact), or raise the ceiling only with a measured reason in the plan.`);
  process.exit(1);
}

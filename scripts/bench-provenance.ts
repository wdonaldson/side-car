/**
 * bench:provenance (F04 T010, FR-012). Builds the fact snapshots of 500 synthetic PRs with and without the provenance and risk providers,
 * prints the report as JSON, and exits 1 when what they add is above the ceiling (a fraction of the 25 ms the spec allows). The measuring
 * is in server/src/sections/facts/bench; this is the thin command around it.
 */
import { pathToFileURL, fileURLToPath } from 'node:url';

// A dynamic import: the scripts project does not compile the server's sources, tsx runs them.
const run = pathToFileURL(fileURLToPath(new URL('../server/src/sections/facts/bench/run.ts', import.meta.url))).href;
const { runProvenanceBenchmark } = (await import(run)) as { runProvenanceBenchmark: () => Promise<{ ok: boolean; addedMs: number; ceilingMs: number; budgetMs: number }> };

const report = await runProvenanceBenchmark();
console.log(JSON.stringify(report, null, 2));
if (!report.ok) {
  console.error(`bench:provenance: the providers add ${report.addedMs.toFixed(2)} ms over 500 PRs, above the ceiling of ${report.ceilingMs} ms (the budget is ${report.budgetMs} ms). Fix: find what now costs time per PR (a recompile, a walk per fact, an explain on every PR), or raise the ceiling only with a measured reason in the plan.`);
  process.exit(1);
}

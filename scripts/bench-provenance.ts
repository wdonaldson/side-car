/**
 * bench:provenance (F04 T010, FR-012). Builds the fact snapshots of 500 synthetic PRs with and without the provenance and risk providers,
 * prints the report as JSON, and exits 1 when what they add is above the ceiling (a fraction of the 25 ms the spec allows). The measuring
 * is in server/src/sections/facts/bench; this is the thin command around it.
 */
import { pathToFileURL, fileURLToPath } from 'node:url';

// A dynamic import: the scripts project does not compile the server's sources, tsx runs them.
const run = pathToFileURL(fileURLToPath(new URL('../server/src/sections/facts/bench/run.ts', import.meta.url))).href;
const { runProvenanceBenchmark, CEILING_MS } = (await import(run)) as {
  runProvenanceBenchmark: (opts?: { ceilingMs?: number }) => Promise<{ ok: boolean; addedMs: number; ceilingMs: number; budgetMs: number }>;
  CEILING_MS: number;
};
// The ceiling is for a quiet laptop. A shared CI runner is slower, and the feature's few milliseconds slow with it (it measured 25.06 and 36.46 ms
// there against 15 on a laptop: main went red on a clean change). So the ceiling is stretched by how slow this machine is right now, measured by a
// fixed piece of work that is not the code under test (the same calibration the timing tests use, #683): a runner twice as slow gets twice the room,
// and code that got twice as slow on a quiet machine still fails, because the calibration does not run it. Never stretched past 3x.
const testing = pathToFileURL(fileURLToPath(new URL('../packages/core/src/testing.ts', import.meta.url))).href;
const { runnerSlowness } = (await import(testing)) as { runnerSlowness: () => number };
const slowness = runnerSlowness();

const report = { ...(await runProvenanceBenchmark({ ceilingMs: CEILING_MS * slowness })), runnerSlowness: Number(slowness.toFixed(2)) };
console.log(JSON.stringify(report, null, 2));
if (!report.ok) {
  console.error(`bench:provenance: the providers add ${report.addedMs.toFixed(2)} ms over 500 PRs, above the ceiling of ${report.ceilingMs.toFixed(2)} ms (${CEILING_MS} ms on a quiet laptop, times ${report.runnerSlowness} for this machine; the budget is ${report.budgetMs} ms on a quiet one). Fix: find what now costs time per PR (a recompile, a walk per fact, an explain on every PR), or raise the ceiling only with a measured reason in the plan.`);
  process.exit(1);
}

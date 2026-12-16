import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';
import type { AbsPath, ReviewEngine, ReviewInput, RunHistory, RunLimits } from '@prdash/contracts';
import { createMockEngine } from '@prdash/mock-engine';
import { createFixedClock } from '@prdash/mock-shared';
import { CASE_DIR, caseSchemaJson, loadCases, readScenario, resolveCase, type ResolvedCase } from './case.js';
import { buildPrompt, builtinPrompt, promptFromFile, type PromptTemplate } from './prompt.js';
import { DEFAULT_MARGIN, checkAgainstBaseline, markdown, scorecard, toBaseline, type Baseline } from './report.js';
import { runEval, type RunReport } from './run.js';
import { SIZE_LIMIT, skipReason } from './size.js';

/**
 * `npm run eval:agent` (#146): scores a review engine over the labelled set and writes a scorecard. The mock engine is the
 * default and costs nothing. A real engine is opt-in: `--real --engine-module <file> --model <name>`, the estimated cost is
 * printed first, and nothing is spent without `--yes`. It never runs in CI. The harness holds no credential: the engine
 * module reads its own configured credentials (by reference, from the keychain or a file path) when it is created.
 */

export const BASELINE_FILE = fileURLToPath(new URL('../baseline.json', import.meta.url));
export const SCHEMA_FILE = fileURLToPath(new URL('../case.schema.json', import.meta.url));

export interface Io {
  out(text: string): void;
  err(text: string): void;
  /** The environment, passed in so the harness itself never reads it. */
  env: Readonly<Record<string, string | undefined>>;
}

const USAGE = `Usage: npm run eval:agent -- [options]
  (no options)           score the mock engine over mocks/eval/cases and print the summary
  --check                fail if recall or precision dropped more than the margin below the committed baseline,
                         or any case broke an invariant (the regression gate; mock engine only)
  --update-baseline      write the current mock scores as the baseline (a deliberate act: commit it with the reason)
  --margin N             the allowed drop, as a fraction (default ${DEFAULT_MARGIN})
  --out DIR              write scorecard.json and scorecard.md there (default eval-results)
  --json                 print the scorecard JSON instead of the summary
  --cases DIR            another folder of cases      --scenario NAME|FILE   another shared scenario
  --model NAME           (repeatable) the model to report; --prompt-file FILE (repeatable) a prompt to score
  --write-schema         regenerate mocks/eval/case.schema.json
Real engines (never in CI): --real --engine-module FILE --model NAME [--engine-id ID] [--max-usd N] --yes
  FILE exports createEngine(): ReviewEngine. The estimate is printed first; without --yes nothing runs.`;

const NO_HISTORY: RunHistory = { recent: () => Promise.resolve([]) };
const MOCK_LIMITS: RunLimits = { maxTurns: 50, maxMicros: null, wallMs: 600_000, silenceMs: 120_000 };
const REAL_LIMITS: RunLimits = { maxTurns: 25, maxMicros: 1_000_000, wallMs: 600_000, silenceMs: 120_000 };

const fail = (io: Io, text: string): number => (io.err(`${text}\n`), 1);

function mockEngineFor(cases: readonly ResolvedCase[], scenario: unknown): { engine: ReviewEngine; model: string } {
  const base = (scenario as { engine: { model: string; rates: unknown; usageLimitResetsInMs?: number } }).engine;
  const engineScenario = {
    engine: {
      model: base.model,
      rates: base.rates,
      scripts: cases.filter((c) => c.script !== null).map((c) => ({ repo: c.target.repo, number: c.target.number, ...c.script })),
    },
  };
  return { engine: createMockEngine({ scenario: engineScenario, billing: 'api-key', clock: createFixedClock('2026-03-02T10:00:00Z'), stepMs: 0 }), model: base.model };
}

async function loadRealEngine(file: string): Promise<ReviewEngine> {
  const mod = (await import(pathToFileURL(resolve(file)).href)) as { createEngine?: () => ReviewEngine | Promise<ReviewEngine> };
  if (typeof mod.createEngine !== 'function') throw new Error(`${file} must export createEngine(): ReviewEngine`);
  return mod.createEngine();
}

const dollars = (micros: number | null): string => (micros === null ? 'unknown (the engine reports no dollars)' : `$${(micros / 1e6).toFixed(2)}`);

export async function main(argv: readonly string[], io: Io): Promise<number> {
  let v;
  try {
    v = parseArgs({
      args: [...argv],
      allowPositionals: false,
      options: {
        check: { type: 'boolean' }, 'update-baseline': { type: 'boolean' }, margin: { type: 'string' }, out: { type: 'string' }, json: { type: 'boolean' },
        cases: { type: 'string' }, scenario: { type: 'string' }, model: { type: 'string', multiple: true }, 'prompt-file': { type: 'string', multiple: true },
        real: { type: 'boolean' }, 'engine-module': { type: 'string' }, 'engine-id': { type: 'string' }, 'max-usd': { type: 'string' }, yes: { type: 'boolean' },
        'write-schema': { type: 'boolean' }, help: { type: 'boolean' },
      },
    }).values;
  } catch (e) {
    return fail(io, `${e instanceof Error ? e.message : String(e)}\n${USAGE}`);
  }
  if (v.help === true) return (io.out(`${USAGE}\n`), 0);
  if (v['write-schema'] === true) {
    writeFileSync(SCHEMA_FILE, `${JSON.stringify(caseSchemaJson(), null, 2)}\n`);
    return (io.out(`Wrote ${SCHEMA_FILE}\n`), 0);
  }
  const real = v.real === true;
  if (real && (v.check === true || v['update-baseline'] === true)) return fail(io, 'The baseline is for the mock engine only: --check and --update-baseline cannot be used with --real.');
  const margin = v.margin === undefined ? undefined : Number(v.margin);
  if (margin !== undefined && !(margin >= 0 && margin <= 1)) return fail(io, '--margin must be a fraction between 0 and 1.');

  const scenario = readScenario(v.scenario);
  let cases: ResolvedCase[];
  try {
    cases = loadCases(v.cases ?? CASE_DIR).map((c) => resolveCase(c, scenario));
  } catch (e) {
    return fail(io, e instanceof Error ? e.message : String(e));
  }
  const prompts: PromptTemplate[] = (v['prompt-file'] ?? []).length === 0 ? [builtinPrompt()] : (v['prompt-file'] ?? []).map((f) => promptFromFile(readFileSync(f, 'utf8')));

  let engine: ReviewEngine;
  let engineId: string;
  let models: string[];
  let limits: RunLimits;
  if (real) {
    if (io.env['CI'] !== undefined && io.env['CI'] !== '') return fail(io, 'Real-engine evaluation never runs in CI.');
    if (v['engine-module'] === undefined) return fail(io, '--real needs --engine-module <file>.');
    if ((v.model ?? []).length === 0) return fail(io, '--real needs --model <name>: a real run never guesses the model.');
    engine = await loadRealEngine(v['engine-module']);
    engineId = v['engine-id'] ?? engine.id;
    models = v.model ?? [];
    limits = REAL_LIMITS;
    const probe = await engine.probe();
    if (!probe.installed) return fail(io, `The engine is not available: ${probe.detail}`);
    // The estimate comes first, always: what this run is expected to cost, before anything is sent.
    let p50: number | null = 0;
    let p90: number | null = 0;
    const reviewable = cases.filter((c) => skipReason(c.size, SIZE_LIMIT) === null);
    for (const model of models) for (const prompt of prompts) for (const c of reviewable) {
      const input: ReviewInput = { jobId: `eval-${c.id}`, worktree: null, contextDir: '/' as AbsPath, model, prompt: buildPrompt(c, prompt), findingsSchema: {}, env: {} };
      const est = await engine.estimate(input, NO_HISTORY);
      p50 = p50 === null || est.p50Micros === null ? null : p50 + est.p50Micros;
      p90 = p90 === null || est.p90Micros === null ? null : p90 + est.p90Micros;
    }
    const runs = reviewable.length * models.length * prompts.length + cases.filter((c) => c.expect.injection === true).length * models.length * prompts.length;
    io.out(`Estimated cost of this evaluation: typical ${dollars(p50)}, worst case ${dollars(p90)}, for ${runs} engine runs (${cases.length - reviewable.length} PRs skipped as too large). Engine: ${engineId} (${probe.billing} billing).\n`);
    const cap = v['max-usd'] === undefined ? null : Number(v['max-usd']);
    if (cap !== null && (p90 === null || p90 / 1e6 > cap)) return fail(io, `The worst-case estimate is not under --max-usd ${cap}. Nothing was run.`);
    if (v.yes !== true) return fail(io, 'Nothing was run. Add --yes to spend this.');
  } else {
    const m = mockEngineFor(cases, scenario);
    engine = m.engine;
    engineId = 'mock';
    models = (v.model ?? []).length === 0 ? [m.model] : (v.model ?? []);
    limits = MOCK_LIMITS;
  }

  const runs: RunReport[] = [];
  for (const model of models) for (const prompt of prompts) runs.push(await runEval({ engine, engineId, model, prompt, limits, strictInjection: !real }, cases));
  const card = scorecard(runs);

  if (v['update-baseline'] === true) {
    writeFileSync(BASELINE_FILE, `${JSON.stringify(toBaseline(card, margin ?? DEFAULT_MARGIN), null, 2)}\n`);
    io.out(`Wrote ${BASELINE_FILE}\n`);
  }
  const outDir = resolve(v.out ?? 'eval-results');
  if (v.check !== true) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'scorecard.json'), `${JSON.stringify(card, null, 2)}\n`);
    writeFileSync(join(outDir, 'scorecard.md'), markdown(card));
  }
  if (v.check === true) {
    let baseline: Baseline;
    try {
      baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) as Baseline;
    } catch {
      return fail(io, `No baseline at ${BASELINE_FILE}. Run \`npm run eval:agent -- --update-baseline\`.`);
    }
    const r = checkAgainstBaseline(card, baseline, margin);
    for (const n of r.notes) io.out(`note: ${n}\n`);
    if (!r.ok) return fail(io, `eval:agent --check failed:\n${r.problems.map((p) => `  - ${p}`).join('\n')}`);
    const t = card.runs[0]?.totals;
    io.out(`eval:agent --check passed: ${card.runs.length} run(s) over ${t?.cases ?? 0} cases, precision ${t?.precision}, recall ${t?.recall}.\n`);
    return 0;
  }
  io.out(v.json === true ? `${JSON.stringify(card, null, 2)}\n` : `${markdown(card)}\nWritten to ${outDir}/scorecard.json and scorecard.md\n`);
  return card.runs.every((r) => r.totals.invariantFailures === 0) ? 0 : 1;
}

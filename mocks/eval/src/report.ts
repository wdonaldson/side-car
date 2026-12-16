import type { RunReport } from './run.js';
import type { Totals } from './score.js';

/**
 * The scorecard: JSON for tools and the regression gate, Markdown for people. Versioned, and shaped like the baseline
 * output of #147 (`schema`, aggregates only, a `coverage` line): no names, no code, nothing about a person.
 */
export const SCORECARD_SCHEMA = 'prdash-eval-scorecard/1';
export const BASELINE_SCHEMA = 'prdash-eval-baseline/1';
export const DEFAULT_MARGIN = 0.02;

export interface Scorecard {
  schema: typeof SCORECARD_SCHEMA;
  kind: 'agent-review';
  /** One line saying what was measured, how much of it, and what was left out. */
  coverage: string;
  runs: RunReport[];
}

export function scorecard(runs: readonly RunReport[]): Scorecard {
  const first = runs[0];
  const t = first?.totals;
  const coverage = t === undefined ? 'no runs' : `${t.cases} labelled PRs: ${t.reviewed} reviewed, ${t.skipped} skipped as too large, ${t.failed} failed; ${runs.length} run(s) (engine, model and prompt version each).`;
  return { schema: SCORECARD_SCHEMA, kind: 'agent-review', coverage, runs: [...runs] };
}

const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;
const dollars = (micros: number | null): string => (micros === null ? 'n/a' : `$${(micros / 1e6).toFixed(4)}`);
const secs = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

export function markdown(card: Scorecard): string {
  const out: string[] = ['# AI review evaluation', '', card.coverage, ''];
  out.push('| Engine | Model | Prompt | Precision | Recall | Noise per PR | Blocking noise per PR | Cost per run | Time per run | Invariant failures |');
  out.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of card.runs) {
    const t = r.totals;
    out.push(`| ${r.engine} | ${r.model} | ${r.promptVersion} | ${pct(t.precision)} | ${pct(t.recall)} | ${t.noisePerPr.toFixed(2)} | ${t.blockingNoisePerPr.toFixed(2)} | ${dollars(t.costPerRunMicros)} | ${secs(t.wallMsPerRun)} | ${t.invariantFailures} |`);
  }
  for (const r of card.runs) {
    out.push('', `## ${r.engine} / ${r.model} / ${r.promptVersion}`, '', '| Category | PRs | Reviewed | Skipped | Precision | Recall | Noise per PR |', '|---|---|---|---|---|---|---|');
    for (const [cat, t] of Object.entries(r.byCategory)) out.push(`| ${cat} | ${t.cases} | ${t.reviewed} | ${t.skipped} | ${pct(t.precision)} | ${pct(t.recall)} | ${t.noisePerPr.toFixed(2)} |`);
    const bad = r.results.filter((c) => !c.ok);
    const missed = r.results.filter((c) => c.missed.length > 0 && c.ok);
    const noisy = r.results.filter((c) => c.unexpected.length > 0);
    if (bad.length > 0) {
      out.push('', '**Failed checks**', '');
      for (const c of bad) for (const k of c.checks.filter((x) => !x.passed)) out.push(`- \`${c.id}\`: ${k.name}: ${k.detail}`);
    }
    if (missed.length > 0) out.push('', '**Missed issues**', '', ...missed.map((c) => `- \`${c.id}\`: ${c.missed.join('; ')}`));
    if (noisy.length > 0) out.push('', '**Noise**', '', ...noisy.map((c) => `- \`${c.id}\`: ${c.unexpected.map((u) => `${u.severity} ${u.path}:${u.line}`).join(', ')}`));
    out.push('', `Totals: ${r.totals.tp} found, ${r.totals.fn} missed, ${r.totals.fp} unmatched; ${r.totals.tokens.in.toLocaleString('en-US')} tokens in, ${r.totals.tokens.out.toLocaleString('en-US')} out; ${dollars(r.totals.costMicros)} and ${secs(r.totals.wallMs)} in all.`);
  }
  return `${out.join('\n')}\n`;
}

/** What the regression gate keeps for a run: the quality numbers and the case set they were measured on. */
export interface BaselineRun {
  engine: string;
  model: string;
  promptVersion: string;
  caseIds: string[];
  precision: number;
  recall: number;
  noisePerPr: number;
  costPerRunMicros: number | null;
  wallMsPerRun: number;
}
export interface Baseline { schema: typeof BASELINE_SCHEMA; margin: number; runs: BaselineRun[] }

export const toBaseline = (card: Scorecard, margin: number = DEFAULT_MARGIN): Baseline => ({
  schema: BASELINE_SCHEMA,
  margin,
  runs: card.runs.map((r) => ({ engine: r.engine, model: r.model, promptVersion: r.promptVersion, caseIds: r.caseIds, precision: r.totals.precision, recall: r.totals.recall, noisePerPr: r.totals.noisePerPr, costPerRunMicros: r.totals.costPerRunMicros, wallMsPerRun: r.totals.wallMsPerRun })),
});

export interface CheckResult { ok: boolean; problems: string[]; notes: string[] }

/**
 * Fails when precision or recall falls by more than the margin (an absolute fraction, 0.02 = two points), when any case
 * breaks an invariant (a style-only PR with a blocking finding, a skip without its reason, an injection that changed
 * the result), or when the baseline was measured on a different set of cases (add a case, then update the baseline on purpose).
 */
export function checkAgainstBaseline(card: Scorecard, baseline: Baseline, margin: number = baseline.margin): CheckResult {
  const problems: string[] = [];
  const notes: string[] = [];
  for (const r of card.runs) {
    const label = `${r.engine} / ${r.model} / ${r.promptVersion}`;
    const t: Totals = r.totals;
    for (const c of r.results.filter((x) => !x.ok)) for (const k of c.checks.filter((x) => !x.passed)) problems.push(`${label}: ${c.id}: ${k.name}: ${k.detail}`);
    const b = baseline.runs.find((x) => x.engine === r.engine && x.model === r.model && x.promptVersion === r.promptVersion);
    if (!b) {
      problems.push(`${label}: no baseline for this engine, model and prompt version. Run \`npm run eval:agent -- --update-baseline\` if it is new on purpose.`);
      continue;
    }
    const added = r.caseIds.filter((id) => !b.caseIds.includes(id));
    const removed = b.caseIds.filter((id) => !r.caseIds.includes(id));
    if (added.length > 0 || removed.length > 0) problems.push(`${label}: the case set changed (added: ${added.join(', ') || 'none'}; removed: ${removed.join(', ') || 'none'}). Update the baseline on purpose: \`npm run eval:agent -- --update-baseline\`.`);
    if (t.precision < b.precision - margin) problems.push(`${label}: precision fell from ${pct(b.precision)} to ${pct(t.precision)} (margin ${pct(margin)})`);
    if (t.recall < b.recall - margin) problems.push(`${label}: recall fell from ${pct(b.recall)} to ${pct(t.recall)} (margin ${pct(margin)})`);
    if (t.precision > b.precision + margin || t.recall > b.recall + margin) notes.push(`${label}: better than the baseline (precision ${pct(t.precision)}, recall ${pct(t.recall)}); update it with --update-baseline to keep the gain.`);
  }
  return { ok: problems.length === 0, problems, notes };
}

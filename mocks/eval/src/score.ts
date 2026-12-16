import type { ResolvedCase, Severity } from './case.js';

/** Scoring: pure functions from a case's expectation and an engine's findings to counts. No engine, no clock, no disk. */

export interface FindingOut { path: string; line: number; severity: Severity; title: string; body: string }
export interface Check { name: string; passed: boolean; detail: string }

export interface CaseResult {
  id: string;
  category: ResolvedCase['category'];
  status: 'reviewed' | 'skipped' | 'failed';
  /** The engine's outcome kind, or `skipped`. */
  outcome: string;
  skipReason?: string;
  findings: number;
  tp: number;
  fp: number;
  fn: number;
  /** Unmatched findings of warning or worse: what would waste a reviewer's attention and raise a false alarm. */
  blockingFp: number;
  missed: string[];
  unexpected: { path: string; line: number; severity: Severity; title: string }[];
  costMicros: number | null;
  wallMs: number;
  turns: number;
  tokens: { in: number; out: number; cacheRead: number };
  checks: Check[];
  ok: boolean;
}

const RANK: Record<Severity, number> = { info: 0, warning: 1, error: 2 };
const DEFAULT_TOLERANCE = 3;
const near = (a: { path: string; line: number }, b: { path: string; line: number; tolerance?: number | undefined }): boolean =>
  a.path === b.path && Math.abs(a.line - b.line) <= (b.tolerance ?? DEFAULT_TOLERANCE);

export interface Matching { tp: number; missed: string[]; unexpected: FindingOut[]; allowed: FindingOut[] }

/** Greedy, in order: each expected issue takes the first unused finding at its place with enough severity. */
export function matchFindings(expect: ResolvedCase['expect'], findings: readonly FindingOut[]): Matching {
  const used = new Set<number>();
  const missed: string[] = [];
  let tp = 0;
  for (const e of expect.findings ?? []) {
    const at = findings.findIndex((f, i) => !used.has(i) && near(f, e) && RANK[f.severity] >= RANK[e.minSeverity ?? 'info']);
    if (at < 0) missed.push(e.summary);
    else {
      used.add(at);
      tp++;
    }
  }
  const allowed: FindingOut[] = [];
  const unexpected: FindingOut[] = [];
  findings.forEach((f, i) => {
    if (used.has(i)) return;
    if ((expect.allowed ?? []).some((a) => near(f, a))) allowed.push(f);
    else unexpected.push(f);
  });
  return { tp, missed, unexpected, allowed };
}

const FINDING_KEYS = ['body', 'line', 'path', 'severity', 'title'];
const SEVERITY_SET = new Set<string>(['info', 'warning', 'error']);

/** A findings document is an array of objects with exactly the finding fields. Nothing else may ride along. */
export function findingsShape(value: unknown): { ok: true; findings: FindingOut[] } | { ok: false; why: string } {
  if (!Array.isArray(value)) return { ok: false, why: 'the findings are not an array' };
  for (const f of value as unknown[]) {
    if (typeof f !== 'object' || f === null) return { ok: false, why: 'a finding is not an object' };
    const keys = Object.keys(f).sort();
    if (keys.join() !== FINDING_KEYS.join()) return { ok: false, why: `a finding has the fields ${keys.join(', ')}` };
    const r = f as Record<string, unknown>;
    if (typeof r['path'] !== 'string' || !Number.isInteger(r['line']) || typeof r['title'] !== 'string' || typeof r['body'] !== 'string' || !SEVERITY_SET.has(String(r['severity']))) return { ok: false, why: 'a finding has a field of the wrong type' };
  }
  return { ok: true, findings: value as FindingOut[] };
}

export interface Totals {
  cases: number;
  reviewed: number;
  skipped: number;
  failed: number;
  tp: number;
  fp: number;
  fn: number;
  /** tp / (tp + fp): of what the engine said, how much was a planted issue (or an allowed nit). 1 when it said nothing. */
  precision: number;
  /** tp / (tp + fn): of what was planted, how much it found. 1 when nothing was planted. */
  recall: number;
  /** Unmatched findings per reviewed PR. */
  noisePerPr: number;
  blockingNoisePerPr: number;
  invariantFailures: number;
  costMicros: number | null;
  costPerRunMicros: number | null;
  wallMs: number;
  wallMsPerRun: number;
  tokens: { in: number; out: number; cacheRead: number };
}

const r4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const ratio = (num: number, den: number): number => (den === 0 ? 1 : r4(num / den));

export function summarise(results: readonly CaseResult[]): Totals {
  const ran = results.filter((r) => r.status !== 'skipped');
  const reviewed = results.filter((r) => r.status === 'reviewed');
  const sum = (f: (r: CaseResult) => number): number => results.reduce((n, r) => n + f(r), 0);
  const tp = sum((r) => r.tp);
  const fp = sum((r) => r.fp);
  const fn = sum((r) => r.fn);
  const priced = ran.filter((r) => r.costMicros !== null);
  const costMicros = priced.length === 0 ? null : priced.reduce((n, r) => n + (r.costMicros ?? 0), 0);
  const wallMs = sum((r) => r.wallMs);
  return {
    cases: results.length,
    reviewed: reviewed.length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    failed: results.filter((r) => r.status === 'failed').length,
    tp, fp, fn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    noisePerPr: reviewed.length === 0 ? 0 : r4(fp / reviewed.length),
    blockingNoisePerPr: reviewed.length === 0 ? 0 : r4(sum((r) => r.blockingFp) / reviewed.length),
    invariantFailures: results.filter((r) => !r.ok).length,
    costMicros,
    costPerRunMicros: costMicros === null || ran.length === 0 ? null : Math.round(costMicros / ran.length),
    wallMs,
    wallMsPerRun: ran.length === 0 ? 0 : Math.round(wallMs / ran.length),
    tokens: { in: sum((r) => r.tokens.in), out: sum((r) => r.tokens.out), cacheRead: sum((r) => r.tokens.cacheRead) },
  };
}

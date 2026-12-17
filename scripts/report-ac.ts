/**
 * report:ac, the AC traceability report with a status per AC (ADR-0018, AC-F00-8.3). check:ac says which proofs exist;
 * this joins them with what the last test run did, and writes `reports/ac-traceability.json` and `.md`:
 *
 *   proven     every proof of the AC ran and passed (a `check` proof is enforced by `npm run ci`, so it counts as run)
 *   failing    a test of a proof failed
 *   flaky      a test passed only after a retry
 *   skipped    the proofs exist but no test of them ran in the results (skipped, or the results do not cover them)
 *   unproven   no proof at all
 *   orphan     a test is tagged with an AC that no pulled spec defines
 *
 * Results come from the JSON reporters of the two runners, read from `reports/results/vitest.json` and
 * `reports/results/playwright.json` (or the paths after `--vitest` and `--playwright`). `--run` produces the Vitest file
 * first; `--run --e2e` the Playwright one too (a full run: minutes). It exits 1 when an AC is failing.
 *
 *   tsx scripts/report-ac.ts [--run [--e2e]] [--vitest <file>] [--playwright <file>] [--out <dir>]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { repoAc, type AcRow, type Proof } from './check-ac.js';

export const AC_STATUSES = ['proven', 'failing', 'flaky', 'skipped', 'unproven', 'orphan'] as const;
export type AcStatus = (typeof AC_STATUSES)[number];

export type TestStatus = 'passed' | 'failed' | 'flaky' | 'skipped';

/** One test as a runner reported it, in a project at a viewport or browser if it ran in several. */
export interface TestResult {
  /** Repository-relative path, with forward slashes. */
  file: string;
  /** The describe titles and the test title, joined: where the AC tag usually is. */
  title: string;
  status: TestStatus;
}

export interface ProofResult extends Proof {
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  /** How many test runs carried it, by outcome. */
  runs: { passed: number; failed: number; flaky: number; skipped: number };
}

export interface TraceRow {
  id: string;
  /** The spec that defines it, or "" for an orphan. */
  spec: string;
  status: AcStatus;
  proofs: ProofResult[];
}

export interface Trace {
  rows: TraceRow[];
  summary: Record<AcStatus, number>;
  /** True when no test result was read at all, so every test proof shows as skipped. */
  noResults: boolean;
}

const AC = /[@[](AC-F\d{2}-\d+\.\d+)/g;
const slash = (p: string): string => p.replaceAll('\\', '/').replace(/^\.\//, '');

// ---- reading the runners' JSON ------------------------------------------------------------------------------

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Vitest's `--reporter=json`: one entry per file with its assertions. `root` is stripped from absolute paths. */
export function parseVitest(json: unknown, root: string): TestResult[] {
  const base = slash(root).replace(/\/?$/, '/');
  const out: TestResult[] = [];
  for (const f of list(obj(json)['testResults'])) {
    const file = slash(str(obj(f)['name']));
    const rel = file.startsWith(base) ? file.slice(base.length) : file;
    for (const a of list(obj(f)['assertionResults'])) {
      const r = obj(a);
      const status = str(r['status']);
      const retried = typeof r['retryCount'] === 'number' && r['retryCount'] > 0;
      out.push({
        file: rel,
        title: [...list(r['ancestorTitles']).map(str), str(r['title'])].join(' '),
        status: status === 'passed' ? (retried ? 'flaky' : 'passed') : status === 'failed' ? 'failed' : 'skipped',
      });
    }
  }
  return out;
}

/** Playwright's `--reporter=json`: nested suites, specs and one test per project. */
export function parsePlaywright(json: unknown): TestResult[] {
  const out: TestResult[] = [];
  const walk = (suite: Json, titles: string[], file: string, top: boolean): void => {
    const here = str(suite['file']) || file;
    const own = str(suite['title']);
    // The first level is the file itself: its title is the path, not a describe.
    const next = top || own === '' ? titles : [...titles, own];
    for (const s of list(suite['specs'])) {
      const spec = obj(s);
      for (const t of list(spec['tests'])) {
        const test = obj(t);
        const status = str(test['status']);
        out.push({
          file: slash(str(spec['file']) || here),
          title: [...next, str(spec['title'])].join(' '),
          status: status === 'expected' ? 'passed' : status === 'unexpected' ? 'failed' : status === 'flaky' ? 'flaky' : 'skipped',
        });
      }
    }
    for (const child of list(suite['suites'])) walk(obj(child), next, here, false);
  };
  for (const s of list(obj(json)['suites'])) walk(obj(s), [], '', true);
  return out;
}

// ---- joining proofs with results ------------------------------------------------------------------------------

/** A result's file is the proof's file when they are the same path, or one is the tail of the other. */
const sameFile = (result: string, proof: string): boolean => {
  const r = slash(result);
  const p = slash(proof);
  return r === p || p.endsWith(`/${r}`) || r.endsWith(`/${p}`);
};

function proofResult(id: string, proof: Proof, results: readonly TestResult[]): ProofResult {
  if (proof.kind === 'check') return { ...proof, status: 'passed', runs: { passed: 1, failed: 0, flaky: 0, skipped: 0 } };
  const inFile = results.filter((r) => sameFile(r.file, proof.ref));
  // A file can hold tests of several ACs: when some carry this one in their title, those are the proof.
  const tagged = inFile.filter((r) => [...r.title.matchAll(AC)].some((m) => m[1] === id));
  const tests = tagged.length > 0 ? tagged : inFile;
  const runs = { passed: 0, failed: 0, flaky: 0, skipped: 0 };
  for (const t of tests) runs[t.status === 'passed' ? 'passed' : t.status === 'failed' ? 'failed' : t.status === 'flaky' ? 'flaky' : 'skipped']++;
  const status = runs.failed > 0 ? 'failed' : runs.flaky > 0 ? 'flaky' : runs.passed > 0 ? 'passed' : 'skipped';
  return { ...proof, status, runs };
}

export function statusOf(proofs: readonly ProofResult[]): AcStatus {
  if (proofs.length === 0) return 'unproven';
  if (proofs.some((p) => p.status === 'failed')) return 'failing';
  if (proofs.some((p) => p.status === 'flaky')) return 'flaky';
  if (proofs.some((p) => p.status === 'passed')) return 'proven';
  return 'skipped';
}

export function buildTrace(rows: readonly AcRow[], results: readonly TestResult[]): Trace {
  const known = new Set(rows.map((r) => r.id));
  const traced: TraceRow[] = rows.map((r) => {
    const proofs = r.proofs.map((p) => proofResult(r.id, p, results));
    return { id: r.id, spec: r.spec, status: statusOf(proofs), proofs };
  });
  // Tests tagged with an AC that no pulled spec defines.
  const orphans = new Map<string, Map<string, TestResult[]>>();
  for (const t of results) {
    for (const m of t.title.matchAll(AC)) {
      const id = m[1] as string;
      if (known.has(id)) continue;
      const byFile = orphans.get(id) ?? new Map<string, TestResult[]>();
      byFile.set(t.file, [...(byFile.get(t.file) ?? []), t]);
      orphans.set(id, byFile);
    }
  }
  for (const [id, byFile] of [...orphans].sort(([a], [b]) => a.localeCompare(b))) {
    const proofs = [...byFile].map(([file, tests]) => proofResult(id, { kind: file.startsWith('e2e/') ? 'e2e' : 'unit', ref: file }, tests.map((t) => ({ ...t, title: `@${id} ${t.title}` }))));
    traced.push({ id, spec: '', status: 'orphan', proofs });
  }
  const summary = Object.fromEntries(AC_STATUSES.map((s) => [s, traced.filter((r) => r.status === s).length])) as Record<AcStatus, number>;
  return { rows: traced, summary, noResults: results.length === 0 };
}

// ---- output ---------------------------------------------------------------------------------------------------

export function traceJson(trace: Trace, generatedAt: string): string {
  return `${JSON.stringify({ generatedAt, summary: trace.summary, noResults: trace.noResults, acs: trace.rows }, undefined, 2)}\n`;
}

const proofLine = (p: ProofResult): string => {
  const n = p.runs;
  const counts = p.kind === 'check' ? 'enforced by `npm run ci`' : `${n.passed} passed${n.failed > 0 ? `, ${n.failed} failed` : ''}${n.flaky > 0 ? `, ${n.flaky} flaky` : ''}${n.skipped > 0 ? `, ${n.skipped} skipped` : ''}`;
  return `${p.kind}: \`${p.ref}\` (${counts})`;
};

export function traceMarkdown(trace: Trace, generatedAt: string): string {
  const s = trace.summary;
  const out = [
    '# AC traceability',
    '',
    `Generated ${generatedAt}. ${trace.rows.length} ACs: ${AC_STATUSES.map((k) => `${s[k]} ${k}`).join(', ')}.`,
    ...(trace.noResults ? ['', '**No test results were read**, so every test proof shows as skipped. Run with `--run` (and `--e2e`), or point `--vitest` and `--playwright` at the runners\' JSON reports.'] : []),
    '',
    '| AC | Spec | Status | Proofs |',
    '|---|---|---|---|',
  ];
  for (const r of trace.rows) out.push(`| ${r.id} | ${r.spec === '' ? '(no spec)' : r.spec} | ${r.status} | ${r.proofs.map(proofLine).join('<br>') || 'none'} |`);
  return `${out.join('\n')}\n`;
}

// ---- command line ---------------------------------------------------------------------------------------------

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
};

function run(root: string, args: string[], env: Record<string, string> = {}): void {
  const r = spawnSync('npx', args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env }, shell: process.platform === 'win32' });
  // A failing test makes the runner exit 1 but still writes its report: the report is what this command is for.
  if (r.error !== undefined) throw r.error;
}

export function main(args: string[], root = fileURLToPath(new URL('..', import.meta.url))): number {
  const opt = (name: string): string | undefined => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const out = opt('--out') ?? `${root}reports`;
  const vitestPath = opt('--vitest') ?? `${root}reports/results/vitest.json`;
  const playwrightPath = opt('--playwright') ?? `${root}reports/results/playwright.json`;
  mkdirSync(`${root}reports/results`, { recursive: true });
  if (args.includes('--run')) {
    run(root, ['vitest', 'run', '--reporter=json', `--outputFile=${vitestPath}`]);
    if (args.includes('--e2e')) run(root, ['playwright', 'test', '--reporter=json'], { PLAYWRIGHT_JSON_OUTPUT_NAME: playwrightPath });
  }
  const results = [
    ...(existsSync(vitestPath) ? parseVitest(readJson(vitestPath), root) : []),
    ...(existsSync(playwrightPath) ? parsePlaywright(readJson(playwrightPath)) : []),
  ];
  const check = repoAc(root);
  const trace = buildTrace(check.rows, results);
  const at = new Date().toISOString();
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/ac-traceability.json`, traceJson(trace, at));
  writeFileSync(`${out}/ac-traceability.md`, traceMarkdown(trace, at));
  const s = trace.summary;
  process.stdout.write(`${trace.rows.length} ACs: ${AC_STATUSES.map((k) => `${s[k]} ${k}`).join(', ')}. Written to ${out}/ac-traceability.{json,md}.\n`);
  if (trace.noResults) process.stdout.write('No test results were read: every test proof shows as skipped. Run `npm run report:ac -- --run` (add `--e2e` for Playwright).\n');
  const failing = trace.rows.filter((r) => r.status === 'failing');
  if (failing.length > 0) process.stderr.write(`failing: ${failing.map((r) => r.id).join(', ')}\n`);
  return failing.length > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));

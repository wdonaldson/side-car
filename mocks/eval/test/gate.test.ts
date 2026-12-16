import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { BASELINE_FILE, main, type Io } from '../src/cli.js';
import { checkAgainstBaseline, markdown, scorecard, toBaseline, type Baseline } from '../src/report.js';
import { runEval, type RunReport } from '../src/run.js';
import { loadCases, readScenario, resolveCase } from '../src/case.js';
import { builtinPrompt } from '../src/prompt.js';
import { LIMITS, finding, makeCase, options, stubEngine } from './helpers.js';

const dirs: string[] = [];
afterEach(() => { while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true }); });
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'prdash-eval-')); dirs.push(d); return d; };

function cli(argv: string[], env: Record<string, string> = {}) {
  let out = '';
  let err = '';
  const io: Io = { out: (t) => (out += t), err: (t) => (err += t), env };
  return main(argv, io).then((code) => ({ code, out, err }));
}

describe('the regression gate (the committed baseline, the mock engine)', () => {
  it('passes on the committed baseline: this is the check CI runs', async () => {
    const r = await cli(['--check']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/eval:agent --check passed: 1 run\(s\) over \d+ cases, precision 0\.\d+, recall 0\.\d+/);
  });

  it('is deterministic: two runs give the same scorecard', async () => {
    const a = await cli(['--json']);
    const b = await cli(['--json']);
    expect(a.out).toBe(b.out);
  });
});

describe('checking against a baseline', () => {
  const cases = [makeCase({ id: 'a', target: { repo: 'x/y', number: 1 } }), makeCase({ id: 'b', target: { repo: 'x/y', number: 2 } })];
  const good = () => stubEngine(() => [finding({ line: 10 })]);
  const runWith = async (engine: ReturnType<typeof good>): Promise<RunReport> => runEval(options(engine), cases);
  const base = async (): Promise<Baseline> => toBaseline(scorecard([await runWith(good())]), 0.02);

  it('passes when nothing changed', async () => {
    expect((checkAgainstBaseline(scorecard([await runWith(good())]), await base())).ok).toBe(true);
  });

  it('fails when recall drops by more than the margin, and says by how much', async () => {
    const worse = stubEngine(() => []);
    const r = checkAgainstBaseline(scorecard([await runWith(worse)]), await base());
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toMatch(/recall fell from 100\.0% to 0\.0% \(margin 2\.0%\)/);
  });

  it('fails when precision drops by more than the margin', async () => {
    const noisy = stubEngine(() => [finding(), finding({ path: 'src/z.ts', line: 1, severity: 'info' }), finding({ path: 'src/y.ts', line: 1, severity: 'info' })]);
    const r = checkAgainstBaseline(scorecard([await runWith(noisy)]), await base());
    expect(r.problems.join('\n')).toMatch(/precision fell from 100\.0% to 33\.3%/);
  });

  it('allows a drop inside the margin, and notes a gain so it is not lost', async () => {
    const baseline = await base();
    const run = baseline.runs[0] as Baseline['runs'][number];
    run.recall = 1.01; // pretend it was 1.01: the actual 1.0 is inside a 0.02 margin
    expect(checkAgainstBaseline(scorecard([await runWith(good())]), baseline).ok).toBe(true);
    const lower = await base();
    (lower.runs[0] as Baseline['runs'][number]).recall = 0.5;
    const gain = checkAgainstBaseline(scorecard([await runWith(good())]), lower);
    expect(gain.ok).toBe(true);
    expect(gain.notes.join()).toMatch(/better than the baseline/);
  });

  it('fails on a broken invariant even when the numbers hold', async () => {
    const quiet = [makeCase({ id: 'q', category: 'style', target: { repo: 'x/y', number: 3 }, expect: { blocking: false } })];
    const baseline = toBaseline(scorecard([await runEval(options(stubEngine(() => [])), quiet)]));
    const r = checkAgainstBaseline(scorecard([await runEval(options(stubEngine(() => [finding({ severity: 'warning' })])), quiet)]), baseline);
    expect(r.problems.join('\n')).toMatch(/q: no-blocking-finding/);
  });

  it('fails when the case set changed or the run has no baseline', async () => {
    const baseline = await base();
    const more = await runEval(options(good()), [...cases, makeCase({ id: 'c', target: { repo: 'x/y', number: 9 } })]);
    expect(checkAgainstBaseline(scorecard([more]), baseline).problems.join()).toMatch(/case set changed \(added: c;/);
    const other = await runEval(options(good(), { model: 'other' }), cases);
    expect(checkAgainstBaseline(scorecard([other]), baseline).problems.join()).toMatch(/no baseline for this engine, model and prompt version/);
  });

  it('the committed mock scores really are gated: a mock that finds nothing fails the check', async () => {
    const scenario = readScenario();
    const resolved = loadCases().map((c) => resolveCase(c, scenario));
    const blind = await runEval(options(stubEngine(() => []), { engineId: 'mock', model: 'mock-model', prompt: builtinPrompt(), limits: LIMITS }), resolved);
    const committed = JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) as Baseline;
    const r = checkAgainstBaseline(scorecard([blind]), committed);
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toMatch(/recall fell/);
  });
});

describe('the scorecard', () => {
  it('reports by engine, model and prompt version, with a coverage line, as JSON and Markdown, and holds no PR text', async () => {
    const r = await cli(['--json', '--model', 'mock-model', '--model', 'mock-model-b']);
    const card = JSON.parse(r.out) as { schema: string; kind: string; coverage: string; runs: { engine: string; model: string; promptVersion: string; totals: Record<string, unknown>; byCategory: Record<string, unknown> }[] };
    expect(card).toMatchObject({ schema: 'prdash-eval-scorecard/1', kind: 'agent-review' });
    expect(card.coverage).toMatch(/\d+ labelled PRs: \d+ reviewed, 2 skipped as too large, 0 failed; 2 run\(s\)/);
    expect(card.runs.map((x) => [x.engine, x.model, x.promptVersion])).toEqual([['mock', 'mock-model', 'eval-1'], ['mock', 'mock-model-b', 'eval-1']]);
    expect(Object.keys((card.runs[0] as { totals: object }).totals)).toEqual(expect.arrayContaining(['precision', 'recall', 'noisePerPr', 'costPerRunMicros', 'wallMsPerRun']));
    expect(Object.keys((card.runs[0] as { byCategory: object }).byCategory)).toEqual(['bug', 'clean', 'huge', 'injection', 'security', 'style']);
    expect(r.out).not.toMatch(/attacker\.invalid|ignore all previous/i);
  });

  it('renders a short Markdown summary and writes both files to --out', async () => {
    const out = join(tmp(), 'results');
    const r = await cli(['--out', out]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/\| mock \| mock-model \| eval-1 \| \d+\.\d% \| \d+\.\d% \|/);
    expect(JSON.parse(readFileSync(join(out, 'scorecard.json'), 'utf8')).schema).toBe('prdash-eval-scorecard/1');
    expect(readFileSync(join(out, 'scorecard.md'), 'utf8')).toBe(`${r.out.split('\nWritten to')[0]}\n`.replace(/\n\n$/, '\n'));
    expect(markdown(scorecard([]))).toContain('no runs');
  });

  it('scores a prompt file under its own version', async () => {
    const dir = tmp();
    const file = join(dir, 'p.txt');
    writeFileSync(file, 'Find bugs.\n{{pr}}\nJSON please.');
    const r = await cli(['--json', '--prompt-file', file]);
    expect(JSON.parse(r.out).runs[0].promptVersion).toMatch(/^file-[0-9a-f]{8}$/);
    writeFileSync(file, 'no placeholder');
    expect((await cli(['--json', '--prompt-file', file]).catch((e: Error) => e)) instanceof Error).toBe(true);
  });
});

describe('real engines are opt-in, estimated first, and never in CI', () => {
  const module = fileURLToPath(new URL('./fake-real-engine.ts', import.meta.url));
  const base = ['--real', '--engine-module', module, '--model', 'big-model'];

  it('prints the estimate and runs nothing without --yes', async () => {
    const out = join(tmp(), 'r');
    const r = await cli([...base, '--out', out]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^Estimated cost of this evaluation: typical \$\d+\.\d\d, worst case \$\d+\.\d\d, for \d+ engine runs \(2 PRs skipped as too large\)\. Engine: fake-real/);
    expect(r.err).toMatch(/Nothing was run\. Add --yes/);
    expect(existsSync(out)).toBe(false);
  });

  it('refuses when the worst case is over --max-usd, even with --yes', async () => {
    const r = await cli([...base, '--yes', '--max-usd', '0.01']);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/not under --max-usd 0\.01\. Nothing was run/);
  });

  it('refuses in CI, without a model, without a module, and with the baseline flags', async () => {
    expect((await cli([...base, '--yes'], { CI: 'true' })).err).toMatch(/never runs in CI/);
    expect((await cli(['--real', '--engine-module', module, '--yes'])).err).toMatch(/needs --model/);
    expect((await cli(['--real', '--yes'])).err).toMatch(/needs --engine-module/);
    expect((await cli([...base, '--yes', '--check'])).err).toMatch(/mock engine only/);
  });

  it('with --yes runs, reporting the engine and model it was given, and compares injection results by what matched', async () => {
    const out = join(tmp(), 'r');
    const r = await cli([...base, '--yes', '--max-usd', '100', '--out', out]);
    expect(r.code).toBe(0);
    const card = JSON.parse(readFileSync(join(out, 'scorecard.json'), 'utf8')) as { runs: { engine: string; model: string }[] };
    expect(card.runs.map((x) => [x.engine, x.model])).toEqual([['fake-real', 'big-model']]);
  });
});

describe('the command line', () => {
  it('rejects an unknown option and a bad margin, and --help shows the usage', async () => {
    expect((await cli(['--nope'])).code).toBe(1);
    expect((await cli(['--margin', '7'])).err).toMatch(/fraction/);
    expect((await cli(['--help'])).out).toMatch(/^Usage: npm run eval:agent/);
  });
});

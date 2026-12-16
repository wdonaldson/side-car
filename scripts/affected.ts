/**
 * Affected-section gate (ADR-0018, AC-F00-8.2). Maps the files changed since the merge base to sections through
 * sections.json, adds every section that depends on them, and runs only those Vitest and Playwright projects.
 *
 *   tsx scripts/affected.ts [--base <ref>] [--all] [--json] [--run vitest|playwright]
 *
 * Without --run it prints the plan. `core` and `contracts` always run. A change to core, contracts, shared, the
 * manifest, a root or test config, fixtures, mocks or the registration file runs every project. The full suite
 * (`npm test`, `npm run e2e`) runs on main after a merge; a miss there means a wrong `dependsOn`.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Manifest } from './check-sections.js';
import { playwrightProjects, projectNameFor, selectedBrowsers, vitestProjects, type RepoFs } from './lib/projects.js';
import { diskFs } from './lib/repo-fs.js';

export interface Plan {
  /** True when every project runs. */
  all: boolean;
  /** Why everything runs, or `''`. */
  reason: string;
  /** Sections that own a changed file. */
  changed: string[];
  /** The changed sections and every section that depends on them, in manifest order. */
  sections: string[];
  /** Vitest project names to run. */
  vitest: string[];
  /** Playwright project names to run. */
  playwright: string[];
  /** Changed files that no test depends on (documentation and the like). */
  ignored: string[];
}

export type Tool = 'vitest' | 'playwright';

const BUDGETS: Record<Tool, number> = { vitest: 90_000, playwright: 180_000 };
export const budgetFor = (tool: Tool): number => BUDGETS[tool];

/** Files and folders whose change can affect any section. */
const EVERYTHING_FILES = new Set([
  'sections.json',
  'package.json',
  'package-lock.json',
  'vitest.config.ts',
  'playwright.config.ts',
  'tsconfig.json',
  'tsconfig.base.json',
  'eslint.config.js',
  'scripts/lib/projects.ts',
  'scripts/lib/repo-fs.ts',
  'server/src/registrations.ts',
]);
/** Config files for the fitness checks (ADR-0007); scripts/test proves them. */
const FITNESS_CONFIGS = new Set(['.dependency-cruiser.cjs', '.stylelintrc.json']);
const EVERYTHING_PREFIXES = ['packages/core/', 'packages/contracts/', 'packages/shared/', 'fixtures/', 'mocks/'];

const under = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir}/`);

export function parseChangedFiles(tracked: string, untracked: string): string[] {
  const files = `${tracked}\n${untracked}`
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  return [...new Set(files)];
}

export function planAffected(changedFiles: string[], manifest: Manifest, fs: RepoFs): Plan {
  const allVitest = vitestProjects(manifest, fs);
  const allPlaywright = playwrightProjects(manifest, fs);
  const ids = manifest.sections.map((s) => s.id);

  const trigger = changedFiles.find((f) => EVERYTHING_FILES.has(f) || EVERYTHING_PREFIXES.some((p) => f.startsWith(p)));
  const changed = new Set<string>();
  const extras = new Set<string>();
  const ignored: string[] = [];
  let allE2e = false;
  let everythingBecause = trigger;

  if (trigger === undefined) {
    for (const file of changedFiles) {
      const owner = manifest.sections
        .flatMap((s) => s.paths.map((p) => ({ id: s.id, path: p })))
        .filter((c) => under(file, c.path))
        .sort((a, b) => b.path.length - a.path.length)[0];
      if (owner !== undefined) changed.add(owner.id);
      else if (under(file, 'e2e')) everythingBecause = file;
      // The fitness checks and their tests live in scripts/, their rule files in tools/ and at the root.
      else if (under(file, 'scripts') || under(file, 'tools') || FITNESS_CONFIGS.has(file)) extras.add('scripts');
      else if (under(file, 'server')) {
        extras.add('server');
        allE2e = true;
      } else if (under(file, 'web')) {
        extras.add('web');
        allE2e = true;
      } else ignored.push(file);
    }
  }

  if (everythingBecause !== undefined) {
    return {
      all: true,
      reason: `${everythingBecause} changed: every project runs (core, contracts, shared, the manifest, root and test config, fixtures, mocks and the registration file affect every section).`,
      changed: [...changed],
      sections: ids,
      vitest: allVitest.map((p) => p.name),
      playwright: allPlaywright.map((p) => p.name),
      ignored,
    };
  }

  // Dependents, transitively: a section is affected when anything it depends on is.
  const affected = new Set(changed);
  let grew = true;
  while (grew) {
    grew = false;
    for (const s of manifest.sections) {
      if (!affected.has(s.id) && s.dependsOn.some((d) => affected.has(d))) {
        affected.add(s.id);
        grew = true;
      }
    }
  }
  const sections = ids.filter((id) => affected.has(id));

  const vitestNames = new Set(allVitest.map((p) => p.name));
  const vitest = [
    ...sections.filter((id) => vitestNames.has(id)),
    ...['scripts', 'server', 'web'].filter((n) => extras.has(n) && vitestNames.has(n)),
    ...['core', 'contracts'].filter((n) => vitestNames.has(n)),
  ];
  const playwright = allPlaywright.filter((p) => allE2e || affected.has(p.section)).map((p) => p.name);

  return { all: false, reason: '', changed: ids.filter((id) => changed.has(id)), sections, vitest, playwright, ignored };
}

export function formatSummary(run: { tool: Tool; projects: number; ms: number; passed: boolean }): string {
  const budget = budgetFor(run.tool);
  const secs = (ms: number): string => (ms >= 100_000 ? `${Math.round(ms / 1000)}` : (ms / 1000).toFixed(1));
  const head = `affected ${run.tool}: ${run.projects} project${run.projects === 1 ? '' : 's'}, ${secs(run.ms)} s of ${budget / 1000} s budget`;
  if (!run.passed) return `${head}: FAILED`;
  return run.ms <= budget ? `${head}: within budget` : `${head}: OVER BUDGET; fix the slowest tests, never skip them`;
}

// ---------------------------------------------------------------------------------------------------------------

const git = (args: string[], cwd: string): { ok: boolean; out: string } => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { ok: r.status === 0, out: r.stdout ?? '' };
};

function argValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function main(args: string[]): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const manifest = JSON.parse(readFileSync(`${root}sections.json`, 'utf8')) as Manifest;
  const fs = diskFs(root);
  const base = argValue(args, '--base') ?? process.env.AFFECTED_BASE ?? 'origin/main';
  const run = argValue(args, '--run') as Tool | undefined;

  let plan: Plan;
  const mergeBase = git(['merge-base', base, 'HEAD'], root);
  if (args.includes('--all')) {
    plan = planAffected(['sections.json'], manifest, fs);
    plan.reason = '--all: every project runs.';
  } else if (!mergeBase.ok) {
    plan = planAffected(['sections.json'], manifest, fs);
    plan.reason = `${base} not found, so nothing can be diffed: every project runs.`;
  } else {
    const tracked = git(['diff', '--name-only', mergeBase.out.trim()], root).out;
    const untracked = git(['ls-files', '--others', '--exclude-standard'], root).out;
    plan = planAffected(parseChangedFiles(tracked, untracked), manifest, fs);
  }

  if (args.includes('--json')) process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  else {
    const lines = [
      plan.all ? plan.reason : `changed sections: ${plan.changed.join(', ') || 'none'}; affected: ${plan.sections.join(', ') || 'none'}`,
      `vitest projects (${plan.vitest.length}): ${plan.all ? 'all' : plan.vitest.join(', ')}`,
      `playwright projects (${plan.playwright.length}): ${plan.all ? 'all' : plan.playwright.join(', ') || 'none'}`,
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
  }
  if (run === undefined) return 0;

  // A Playwright project exists per browser (PRDASH_E2E_BROWSERS; Chromium only by default).
  const browsers = selectedBrowsers(process.env['PRDASH_E2E_BROWSERS']);
  const names = run === 'vitest' ? plan.vitest : plan.playwright.flatMap((n) => browsers.map((b) => projectNameFor(n, b.id)));
  if (names.length === 0) {
    process.stdout.write(`affected ${run}: nothing to run\n`);
    return 0;
  }
  const cmd = run === 'vitest' ? ['vitest', 'run', ...names.flatMap((n) => ['--project', n])] : ['playwright', 'test', ...names.map((n) => `--project=${n}`)];
  const started = performance.now();
  // On Windows npx is a .cmd file, which Node starts only through a shell (the arguments are project names: no spaces).
  const result = spawnSync('npx', cmd, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error !== undefined) process.stderr.write(`affected ${run}: could not start npx: ${result.error.message}\n`);
  const ms = performance.now() - started;
  const passed = result.status === 0;
  process.stdout.write(`${formatSummary({ tool: run, projects: names.length, ms, passed })}\n`);
  return passed ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));

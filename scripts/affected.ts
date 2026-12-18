/**
 * Affected-section gate (ADR-0018, AC-F00-8.2). Maps the files changed since the merge base to sections through
 * sections.json, adds every section that depends on them, and runs only those Vitest and Playwright projects.
 *
 *   tsx scripts/affected.ts [--base <ref>] [--all] [--enforce] [--json] [--run vitest|playwright|stories]
 *
 * Without --run it prints the plan. `core` and `contracts` always run. A change to core, contracts, shared, the
 * manifest, a root or test config, fixtures, mocks or the registration file runs every project. The full suite
 * (`npm test`, `npm run e2e`, every story) runs on main after a merge and on merge-train pull requests; a miss there
 * means a wrong `dependsOn`.
 *
 * Environment (what CI sets): AFFECTED_ALL=1 is `--all` (main and `train/*` pull requests); AFFECTED_ENFORCE=1 is `--enforce`: a run over
 * its budget then warns, and fails past 1.5 times it, unless every project ran, or half of them or more (a full or wide run has no budget); the budget grows with the projects a run covers. AFFECTED_BASE is the ref to diff against.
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
  /** True when every Playwright project runs (the plan is `all`, or server or web code outside a section changed). */
  allE2e: boolean;
  /** Story files to run, as folders relative to `web/` (`src/sections/ranking`); `[]` with `allStories` false means none. */
  stories: string[];
  /** True when every story runs: the plan is `all`, or shared web code (`web/src/ui`, a root file) changed. */
  allStories: boolean;
  /** How many projects (folders, for the stories) there are in all, so a run can tell it reached past half of them. */
  totals: { vitest: number; playwright: number; stories: number };
  /** Changed files that no test depends on (documentation and the like). */
  ignored: string[];
}

export type Tool = 'vitest' | 'playwright' | 'stories';

const BUDGETS: Record<Tool, number> = { vitest: 90_000, playwright: 180_000, stories: 180_000 };
/** What each project a narrow run covers adds to its budget: a PR that touches a section many others use runs more projects and takes longer. */
const PER_PROJECT: Record<Tool, number> = { vitest: 4_000, playwright: 20_000, stories: 10_000 };
/** A run over its budget only warns; it fails past this many times its budget (a real regression, not a wide section). */
export const FAIL_FACTOR = 1.5;

/** The budget of a run: the flat figure for a narrow run, more as it covers more projects. */
export const budgetFor = (tool: Tool, projects = 0): number => Math.max(BUDGETS[tool], PER_PROJECT[tool] * projects);
export const failAbove = (tool: Tool, projects = 0): number => budgetFor(tool, projects) * FAIL_FACTOR;

/**
 * A run that reaches at least half of all the projects is a wide run, not a narrow one: a section many others depend on (facts, ranking, sync) pulls
 * most of the suite in, and the budget is for a change that stays in its own corner. It is treated as a full run and has no budget; the merge
 * train runs the full suite before main either way (D32).
 */
export const isWide = (projects: number, total: number): boolean => total > 0 && projects * 2 >= total;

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
  const storyFolders = (id: string): string[] =>
    (manifest.sections.find((s) => s.id === id)?.paths ?? []).filter((p) => p.startsWith('web/') && !under(p, 'web/dist')).map((p) => p.slice('web/'.length));
  const ids = manifest.sections.map((s) => s.id);
  const totals = { vitest: allVitest.length, playwright: allPlaywright.length, stories: new Set(ids.flatMap(storyFolders)).size };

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
      allE2e: true,
      stories: [],
      allStories: true,
      totals,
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

  // Stories live beside their screens: the affected sections' own web folders. Shared web code (the ui kit, the shell's root) is used by every story.
  const allStories = extras.has('web');
  const stories = allStories ? [] : [...new Set(sections.flatMap(storyFolders))];
  return { all: false, reason: '', changed: ids.filter((id) => changed.has(id)), sections, vitest, playwright, allE2e, stories, allStories, totals, ignored };
}

/** Whether a run fails: it did not pass, or (when enforced, and not every project ran) it went past 1.5 times its budget. Between the two it only warns. */
export function runFails(run: { tool: Tool; projects?: number; ms: number; passed: boolean; enforce: boolean; all: boolean }): boolean {
  return !run.passed || (run.enforce && !run.all && run.ms > failAbove(run.tool, run.projects));
}

export function formatSummary(run: { tool: Tool; projects: number; ms: number; passed: boolean }): string {
  const budget = budgetFor(run.tool, run.projects);
  const secs = (ms: number): string => (ms >= 100_000 ? `${Math.round(ms / 1000)}` : (ms / 1000).toFixed(1));
  const head = `affected ${run.tool}: ${run.projects} project${run.projects === 1 ? '' : 's'}, ${secs(run.ms)} s of ${budget / 1000} s budget`;
  if (!run.passed) return `${head}: FAILED`;
  if (run.ms <= budget) return `${head}: within budget`;
  const hard = failAbove(run.tool, run.projects);
  return run.ms <= hard
    ? `${head}: over budget (a warning; it fails above ${secs(hard)} s): look at the slowest tests, never skip them`
    : `${head}: OVER BUDGET (fails above ${secs(hard)} s); fix the slowest tests, never skip them`;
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
  const everything = args.includes('--all') || process.env['AFFECTED_ALL'] === '1';
  const enforce = args.includes('--enforce') || process.env['AFFECTED_ENFORCE'] === '1';

  let plan: Plan;
  const mergeBase = git(['merge-base', base, 'HEAD'], root);
  if (everything) {
    plan = planAffected(['sections.json'], manifest, fs);
    plan.reason = 'a full run was asked for (main, a merge-train pull request or --all): every project runs.';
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
      `stories (${plan.allStories ? 'all' : plan.stories.length}): ${plan.allStories ? 'all' : plan.stories.join(', ') || 'none'}`,
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
  }
  if (run === undefined) return 0;

  if (run === 'stories') return runStories(root, plan, enforce);
  // A Playwright project exists per browser (PRDASH_E2E_BROWSERS; Chromium only by default).
  const browsers = selectedBrowsers(process.env['PRDASH_E2E_BROWSERS']);
  const names = run === 'vitest' ? plan.vitest : plan.playwright.flatMap((n) => browsers.map((b) => projectNameFor(n, b.id)));
  if (names.length === 0) {
    process.stdout.write(`affected ${run}: nothing to run\n`);
    return 0;
  }
  const cmd = run === 'vitest' ? ['vitest', 'run', ...names.flatMap((n) => ['--project', n])] : ['playwright', 'test', ...names.map((n) => `--project=${n}`)];
  return execute(root, run, cmd, names.length, plan, enforce, 'npx');
}

/**
 * The story run's command. A section can own web folders with no story files (or none at all: `service`), and Vitest exits 1 when its filter
 * finds no test, so a narrow run passes `--passWithNoTests`: a section without stories has nothing to fail.
 */
export const storiesCommand = (plan: Pick<Plan, 'allStories' | 'stories'>): string[] => [
  'run', 'test:stories', '-w', '@prdash/web', ...(plan.allStories ? [] : ['--', '--passWithNoTests', ...plan.stories]),
];

/** The story tests of the affected sections (or all of them), through the web package's own config. */
function runStories(root: string, plan: Plan, enforce: boolean): number {
  if (!plan.allStories && plan.stories.length === 0) {
    process.stdout.write('affected stories: nothing to run\n');
    return 0;
  }
  const cmd = storiesCommand(plan);
  return execute(root, 'stories', cmd, plan.allStories ? 0 : plan.stories.length, plan, enforce, 'npm');
}

function execute(root: string, tool: Tool, cmd: string[], projects: number, plan: Plan, enforce: boolean, program: 'npx' | 'npm'): number {
  const started = performance.now();
  // On Windows npx is a .cmd file, which Node starts only through a shell (the arguments are project names and folders: no spaces).
  const result = spawnSync(program, cmd, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error !== undefined) process.stderr.write(`affected ${tool}: could not start ${program}: ${result.error.message}\n`);
  const ms = performance.now() - started;
  const passed = result.status === 0;
  const reach = tool === 'vitest' ? [plan.vitest.length, plan.totals.vitest] : tool === 'playwright' ? [plan.playwright.length, plan.totals.playwright] : [plan.stories.length, plan.totals.stories];
  const all = plan.all || (tool === 'stories' && plan.allStories) || (tool === 'playwright' && plan.allE2e) || isWide(reach[0] ?? 0, reach[1] ?? 0);
  process.stdout.write(`${formatSummary({ tool, projects, ms, passed })}${enforce && all ? ' (a full or wide run, half of the projects or more, has no budget)' : ''}\n`);
  return runFails({ tool, projects, ms, passed, enforce, all }) ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));

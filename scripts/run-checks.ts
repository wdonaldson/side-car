/**
 * npm run checks: runs every `check:*` script of package.json, one after the other, and reports all that fail.
 * `npm run ci:core` calls it, so a new check is in ci the moment it exists; nobody edits the `ci:core` line (ADR-0025). A check is a
 * `check:<name>` script, a file `scripts/checks/<name>.ts`, or a generator file (`scripts/generators/<name>.ts --check`: a stale generated
 * file fails). `check:speckit` is left out: it reads a pull request's title and body.
 *
 *   tsx scripts/run-checks.ts [--list]
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { discoveredChecks } from './lib/npm-scripts.js';
import { checkSteps, type CheckStep } from './lib/script-files.js';

export interface Result {
  name: string;
  ok: boolean;
}

/** Runs the checks with `run` (which returns true when the script passed), all of them, in name order. */
export function runChecks<T extends { label: string }>(steps: readonly T[], run: (step: T) => boolean): Result[] {
  return steps.map((step) => ({ name: step.label, ok: run(step) }));
}

function main(argv: string[]): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const pkg = JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { scripts: Record<string, string> };
  const steps: CheckStep[] = checkSteps(discoveredChecks(pkg.scripts), root);
  if (argv.includes('--list')) {
    process.stdout.write(`${steps.map((s) => s.label).join('\n')}\n`);
    return 0;
  }
  const results = runChecks(steps, (step) => {
    process.stdout.write(`\n> ${step.command} ${step.args.join(' ')}\n`);
    return spawnSync(step.command, step.args, { cwd: root, stdio: 'inherit' }).status === 0;
  });
  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    process.stderr.write(`\nchecks: ${failed.length} of ${results.length} failed: ${failed.map((r) => r.name).join(', ')}. Fix: run each one alone (npm run <name>, or npx tsx scripts/checks/<name>.ts, or npm run gen -- <name>).\n`);
    return 1;
  }
  process.stdout.write(`\nchecks: ${results.length} passed.\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));

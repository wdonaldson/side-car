/**
 * npm run checks: runs every `check:*` script of package.json, one after the other, and reports all that fail.
 * `npm run ci:core` calls it, so a new check is one `check:<name>` script and is in ci the moment it exists; nobody edits the
 * `ci:core` line (ADR-0025). `check:speckit` is left out: it reads a pull request's title and body.
 *
 *   tsx scripts/run-checks.ts [--list]
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { discoveredChecks } from './lib/npm-scripts.js';

export interface Result {
  name: string;
  ok: boolean;
}

/** Runs the checks with `run` (which returns true when the script passed), all of them, in name order. */
export function runChecks(names: readonly string[], run: (name: string) => boolean): Result[] {
  return names.map((name) => ({ name, ok: run(name) }));
}

function main(argv: string[]): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const pkg = JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { scripts: Record<string, string> };
  const names = discoveredChecks(pkg.scripts);
  if (argv.includes('--list')) {
    process.stdout.write(`${names.join('\n')}\n`);
    return 0;
  }
  const results = runChecks(names, (name) => {
    process.stdout.write(`\n> npm run ${name}\n`);
    return spawnSync('npm', ['run', name], { cwd: root, stdio: 'inherit' }).status === 0;
  });
  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    process.stderr.write(`\nchecks: ${failed.length} of ${results.length} failed: ${failed.map((r) => r.name).join(', ')}. Fix: run each one alone with npm run <name>.\n`);
    return 1;
  }
  process.stdout.write(`\nchecks: ${results.length} passed.\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));

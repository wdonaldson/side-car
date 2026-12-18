/**
 * npm run gen: runs the generators (F00 T100, ADR-0025): every `scripts/generators/<name>.ts` and every `gen:*` script of package.json.
 *
 *   npm run gen                    run them all
 *   npm run gen -- compose registration   run the ones named
 *   npm run gen -- --list          list them
 *
 * A generator is a file, so adding one edits no shared file. `npm run checks` runs each with `--check`, so a stale generated file fails ci.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GENERATORS_DIR, scriptNames } from './lib/script-files.js';

export interface GenStep {
  name: string;
  command: string;
  args: string[];
}

/** The generators: the files first, then the `gen:*` scripts that have not moved to a file yet. */
export function genSteps(scripts: Readonly<Record<string, string>>, root: string): GenStep[] {
  const files = scriptNames(root, GENERATORS_DIR).map((n): GenStep => ({ name: n, command: 'npx', args: ['tsx', `${GENERATORS_DIR}/${n}.ts`] }));
  const packaged = Object.keys(scripts)
    .filter((k) => k.startsWith('gen:'))
    .sort()
    .map((k): GenStep => ({ name: k.slice(4), command: 'npm', args: ['run', k] }));
  return [...files, ...packaged];
}

/** The steps asked for by name (all when none is named); a name that is not a generator is an error. */
export function pick(steps: readonly GenStep[], names: readonly string[]): { steps: GenStep[]; unknown: string[] } {
  if (names.length === 0) return { steps: [...steps], unknown: [] };
  return { steps: steps.filter((s) => names.includes(s.name)), unknown: names.filter((n) => !steps.some((s) => s.name === n)) };
}

function main(argv: string[]): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const pkg = JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { scripts: Record<string, string> };
  const all = genSteps(pkg.scripts, root);
  if (argv.includes('--list')) {
    process.stdout.write(`${all.map((s) => s.name).join('\n')}\n`);
    return 0;
  }
  const { steps, unknown } = pick(all, argv.filter((a) => !a.startsWith('--')));
  if (unknown.length > 0) {
    process.stderr.write(`gen: no generator named ${unknown.join(', ')}. Fix: npm run gen -- --list shows them.\n`);
    return 1;
  }
  const failed: string[] = [];
  for (const s of steps) {
    process.stdout.write(`\n> gen ${s.name}\n`);
    if (spawnSync(s.command, s.args, { cwd: root, stdio: 'inherit' }).status !== 0) failed.push(s.name);
  }
  if (failed.length > 0) {
    process.stderr.write(`\ngen: ${failed.length} of ${steps.length} failed: ${failed.join(', ')}.\n`);
    return 1;
  }
  process.stdout.write(`\ngen: ${steps.length} ran.\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));

/**
 * The npm scripts `npm run checks` runs: every `check:*` script of package.json except the ones that need a pull request
 * (ADR-0025: a new check is a `check:<name>` script, never an edit to the long `ci:core` line).
 */
export const CHECKS_SCRIPT = 'checks';
/** `check:*` scripts that are not part of `npm run ci`: they read a PR's title and body, which a local run does not have. */
export const CHECKS_EXCLUDED: readonly string[] = ['check:speckit'];

export function discoveredChecks(scripts: Readonly<Record<string, string>>): string[] {
  return Object.keys(scripts)
    .filter((name) => name.startsWith('check:') && !CHECKS_EXCLUDED.includes(name))
    .sort();
}

/**
 * The text an npm script runs, with every `npm run <other>` it calls replaced by that script's own text, so a check can
 * ask "does `npm run ci` run X?" however the script is split (`ci` is `ci:core` plus the browser tests, and `ci:core`
 * runs `npm run checks`, which runs every discovered `check:*` script).
 */
export function expandScript(scripts: Readonly<Record<string, string>>, name: string, seen: ReadonlySet<string> = new Set()): string {
  const body = scripts[name];
  if (body === undefined || seen.has(name)) return '';
  const next = new Set(seen).add(name);
  const called = [...body.matchAll(/npm run ([\w:.-]+)/g)].map((m) => m[1] as string);
  if (name === CHECKS_SCRIPT) called.push(...discoveredChecks(scripts));
  const nested = called.map((other) => expandScript(scripts, other, next));
  const discovered = name === CHECKS_SCRIPT ? discoveredChecks(scripts).map((c) => `npm run ${c}`) : [];
  return [body, ...discovered, ...nested].join(' ');
}

/**
 * Generators and checks that are files (F00 T104, ADR-0025). Adding one used to mean two edits to package.json (`gen:x`, `check:x`), the file
 * every PR edited. A generator is `scripts/generators/<name>.ts`: a script that writes what it generates and, with `--check`, fails when that
 * is not what is committed. A check is `scripts/checks/<name>.ts`: a script that exits non-zero when it fails. `npm run gen` and
 * `npm run checks` find both folders; the `check:*` and `gen:*` scripts of package.json keep working, and move over a file at a time.
 */
import { readdirSync } from 'node:fs';

export const GENERATORS_DIR = 'scripts/generators';
export const CHECKS_DIR = 'scripts/checks';

/** The names of the `.ts` scripts in a folder (a missing folder has none), in name order. */
export function scriptNames(root: string, dir: string): string[] {
  try {
    return readdirSync(`${root}${dir}`)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.d.ts'))
      .map((f) => f.slice(0, -3))
      .sort();
  } catch {
    return [];
  }
}

/** One thing `npm run checks` runs: the command and its arguments, and what to call it in the report. */
export interface CheckStep {
  label: string;
  command: string;
  args: string[];
}

/** The steps of `npm run checks`: every `check:*` script, every `scripts/checks/*.ts`, and every generator with `--check`. */
export function checkSteps(scriptChecks: readonly string[], root: string): CheckStep[] {
  return [
    ...scriptChecks.map((name): CheckStep => ({ label: name, command: 'npm', args: ['run', name] })),
    ...scriptNames(root, CHECKS_DIR).map((n): CheckStep => ({ label: `checks/${n}`, command: 'npx', args: ['tsx', `${CHECKS_DIR}/${n}.ts`] })),
    ...scriptNames(root, GENERATORS_DIR).map((n): CheckStep => ({ label: `generators/${n} --check`, command: 'npx', args: ['tsx', `${GENERATORS_DIR}/${n}.ts`, '--check'] })),
  ];
}

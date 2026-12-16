import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ScenarioError } from './scenario-error.js';

/** The scenario files that ship with the mocks: `mocks/scenarios/<name>.json`. */
export const SCENARIO_DIR = fileURLToPath(new URL('../../scenarios/', import.meta.url));

const NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The names of the scenario files in a directory, sorted. */
export function scenarioNames(dir: string = SCENARIO_DIR): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .filter((n) => NAME.test(n))
    .sort();
}

/**
 * A scenario by name, with `extends` resolved: `{ "name": "x", "extends": "default", "faults": {...} }` is the
 * named file with the other top-level keys replaced. One level only, so a variant never hides what it is based on.
 */
export function loadScenario(name: string, dir: string = SCENARIO_DIR): unknown {
  if (!NAME.test(name) || !scenarioNames(dir).includes(name)) {
    throw new ScenarioError([`Unknown scenario "${name}". Available: ${scenarioNames(dir).join(', ')}`]);
  }
  return readScenario(join(dir, `${name}.json`), dir);
}

/** A scenario file by path, with `extends` resolved against `dir` (default: the file's own folder). */
export function readScenario(file: string, dir: string = dirname(file)): unknown {
  const json = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  if (typeof json !== 'object' || json === null || !('extends' in json)) return json;
  const { extends: parent, ...own } = json as { extends: unknown } & Record<string, unknown>;
  if (typeof parent !== 'string' || !NAME.test(parent) || !scenarioNames(dir).includes(parent)) {
    throw new ScenarioError([`${file}: extends "${String(parent)}" is not a scenario in ${dir}`]);
  }
  const base = JSON.parse(readFileSync(join(dir, `${parent}.json`), 'utf8')) as Record<string, unknown>;
  if ('extends' in base) throw new ScenarioError([`${parent}.json: a scenario can extend only one that does not extend another`]);
  return { ...base, ...own };
}

/**
 * A scenario from what a launcher was given: a name (`empty-org`), a path to a file, or nothing for `default`.
 * `PRDASH_MOCK_SCENARIO` and the mocks' `serve` scripts take either.
 */
export function scenarioFromArg(arg: string | undefined): unknown {
  if (arg === undefined || arg === '') return loadScenario('default');
  return NAME.test(arg) && scenarioNames().includes(arg) ? loadScenario(arg) : readScenario(arg);
}

// The built-in pack is one file per criterion in `packs/builtin/`, assembled into the published pack format (ADR-0025, F00 T088).
// `_pack.json` holds the pack's versions; every other `<order>-<criterion id>.json` is one criterion, in the order of the file names
// (numbers with gaps, so a new criterion goes between two without renaming any). Nobody edits the assembled `packs/builtin.json`:
// `npm run build:builtin` writes it (git ignores it) and the release writes it into the package.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Criterion } from '@prdash/contracts';

/** The pack as published: `packVersion`, `schemaVersion`, `facts` and `criteria`, as `packs/builtin.json` always had them. */
export interface RawBuiltinPack {
  packVersion: string;
  schemaVersion: string;
  facts: string;
  criteria: Criterion[];
}

export const PACK_HEADER_FILE = '_pack.json';
/** `<order>-<id>.json`: a number, a dash, the criterion's id. */
export const CRITERION_FILE = /^(\d+)-(.+)\.json$/;

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));

/** Problems with the file names of a pack folder: a name that is not `<order>-<id>.json`, a repeated order or id, or a name whose id is not the criterion's. */
export function sourceProblems(files: ReadonlyMap<string, unknown>): string[] {
  const problems: string[] = [];
  const orders = new Map<string, string>();
  const ids = new Map<string, string>();
  for (const [file, value] of files) {
    if (file === PACK_HEADER_FILE) continue;
    const m = CRITERION_FILE.exec(file);
    if (m === null) {
      problems.push(`${file}: not named <order>-<criterion id>.json. Fix: rename it, for example 0105-view.my-new-view.json.`);
      continue;
    }
    const order = String(Number(m[1]));
    const id = (value as { id?: unknown } | null)?.id;
    if (id !== m[2]) problems.push(`${file}: the file name says "${m[2] ?? ''}" but the criterion's id is ${JSON.stringify(id)}. Fix: make them the same.`);
    const sameOrder = orders.get(order);
    if (sameOrder !== undefined) problems.push(`${file}: has the same order number as ${sameOrder}. Fix: pick a free number.`);
    else orders.set(order, file);
    const sameId = ids.get(String(m[2]));
    if (sameId !== undefined) problems.push(`${file}: repeats the id of ${sameId}. Fix: remove one.`);
    else ids.set(String(m[2]), file);
  }
  if (!files.has(PACK_HEADER_FILE)) problems.push(`${PACK_HEADER_FILE} is missing. Fix: add it with packVersion, schemaVersion and facts.`);
  return problems;
}

/** The files of a pack folder, in criterion order (by the number in the name), parsed. */
export function readPackFolder(dir: string): Map<string, unknown> {
  const names = readdirSync(dir).filter((f) => f.endsWith('.json'));
  const order = (f: string): number => (CRITERION_FILE.exec(f) === null ? -1 : Number(CRITERION_FILE.exec(f)?.[1]));
  names.sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  return new Map(names.map((f) => [f, readJson(join(dir, f))]));
}

/** The pack folder assembled into the published format. Throws, listing every problem, when the folder is not a pack. */
export function assemblePack(files: ReadonlyMap<string, unknown>): RawBuiltinPack {
  const problems = sourceProblems(files);
  if (problems.length > 0) throw new Error(`The built-in pack folder is not valid: ${problems.join(' ')}`);
  const header = files.get(PACK_HEADER_FILE) as { packVersion: string; schemaVersion: string; facts: string };
  const criteria = [...files].filter(([f]) => f !== PACK_HEADER_FILE).map(([, v]) => v as Criterion);
  return { packVersion: header.packVersion, schemaVersion: header.schemaVersion, facts: header.facts, criteria };
}

/**
 * The built-in pack as published. From a checkout `packs/builtin/` exists and is assembled; in a release only the assembled
 * `packs/builtin.json` is there and it is read as is.
 */
export function readBuiltinPackRaw(file: string): RawBuiltinPack {
  const dir = file.replace(/\.json$/, '');
  if (existsSync(dir) && statSync(dir).isDirectory()) return assemblePack(readPackFolder(dir));
  return readJson(file) as RawBuiltinPack;
}

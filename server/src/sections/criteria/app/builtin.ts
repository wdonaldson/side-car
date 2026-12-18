// The built-in pack (F17 T008), assembled from `packs/builtin/`, one file per criterion (ADR-0025), or read from `packs/builtin.json` in a release.
// The pack is the one source of the defaults; the setting's default, the benchmark and the tests all read it here. An invalid built-in is a start-up failure that names every reason.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Criterion } from '@prdash/contracts';
import { catalogueIds } from '../domain/catalogue.js';
import { validatePack } from '../domain/pack.js';
import { OPERATORS } from '../domain/operators.js';
import { createCriteriaEngine } from '../domain/engine.js';
import { readBuiltinPackRaw, type RawBuiltinPack } from './builtin-source.js';

export interface BuiltinPack {
  packVersion: string;
  schemaVersion: string;
  facts: string;
  criteria: Criterion[];
}

/** From the checkout the file is five folders up; in the release the three bundles sit in `server/src/bin` and the pack beside `sections.json`, three up. */
const CANDIDATES = ['../../../../../packs/builtin.json', '../../../packs/builtin.json'].map((p) => fileURLToPath(new URL(p, import.meta.url)));
/** The pack's file: it is the one beside `packs/builtin/` in a checkout (where the file itself may not be built) or the release's. */
export const BUILTIN_PACK_FILE: string =
  CANDIDATES.find((f) => existsSync(f) || existsSync(f.replace(/\.json$/, ''))) ?? (CANDIDATES[0] as string);
const FILE = BUILTIN_PACK_FILE;

/** The pack as published, not validated: what `packs/builtin.json` holds. For tests and tools that read the raw criteria. */
export const readBuiltinPack = (file: string = FILE): RawBuiltinPack => readBuiltinPackRaw(file);

/** Reads and validates the pack against the catalogue and the engine's own checks. Throws, listing every reason, when it is not valid. */
export function loadBuiltinPack(file: string = FILE): BuiltinPack {
  const raw: unknown = readBuiltinPackRaw(file);
  const report = validatePack(raw, { facts: catalogueIds(), ops: new Set(OPERATORS.map((o) => o.op)) });
  if (!report.ok) throw new Error(`The built-in criteria pack is not valid: ${report.issues.map((i) => `${i.path} ${i.message}`).join('; ')}`);
  const engine = createCriteriaEngine();
  const problems = [...report.rejected, ...report.accepted.flatMap((c) => engine.validate(c))];
  if (problems.length > 0) throw new Error(`The built-in criteria pack is not valid: ${problems.map((i) => `${i.criterionId} ${i.path}: ${i.message}`).join('; ')}`);
  const p = raw as BuiltinPack;
  return { packVersion: p.packVersion, schemaVersion: p.schemaVersion, facts: p.facts, criteria: report.accepted };
}

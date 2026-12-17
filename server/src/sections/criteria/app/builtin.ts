// The built-in pack, read from `packs/builtin.json` (F17 T008). The file is the one source of the defaults; the setting's
// default, the benchmark and the tests all read it here. An invalid built-in is a start-up failure that names every reason.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Criterion } from '@prdash/contracts';
import { catalogueIds } from '../domain/catalogue.js';
import { validatePack } from '../domain/pack.js';
import { OPERATORS } from '../domain/operators.js';
import { createCriteriaEngine } from '../domain/engine.js';

export interface BuiltinPack {
  packVersion: string;
  schemaVersion: string;
  facts: string;
  criteria: Criterion[];
}

const FILE = fileURLToPath(new URL('../../../../../packs/builtin.json', import.meta.url));

/** Reads and validates the pack against the catalogue and the engine's own checks. Throws, listing every reason, when it is not valid. */
export function loadBuiltinPack(file: string = FILE): BuiltinPack {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const report = validatePack(raw, { facts: catalogueIds(), ops: new Set(OPERATORS.map((o) => o.op)) });
  if (!report.ok) throw new Error(`The built-in criteria pack is not valid: ${report.issues.map((i) => `${i.path} ${i.message}`).join('; ')}`);
  const engine = createCriteriaEngine();
  const problems = [...report.rejected, ...report.accepted.flatMap((c) => engine.validate(c))];
  if (problems.length > 0) throw new Error(`The built-in criteria pack is not valid: ${problems.map((i) => `${i.criterionId} ${i.path}: ${i.message}`).join('; ')}`);
  const p = raw as BuiltinPack;
  return { packVersion: p.packVersion, schemaVersion: p.schemaVersion, facts: p.facts, criteria: report.accepted };
}

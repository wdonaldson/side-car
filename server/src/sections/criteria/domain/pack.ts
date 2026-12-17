// Rule packs (ADR-0014): a versioned JSON file of criteria. Importing validates every criterion; an invalid one is listed and
// left out, and the rest apply (the same model as brand packs). Built-in defaults ship as packs/builtin.json. Pure.

import { CRITERIA_SCHEMA_VERSION, type Criterion, type ValidationIssue } from '@prdash/contracts';
import { LIMITS, validateCriterion, type Catalogue } from './schema.js';

export interface Pack {
  packVersion: string;
  schemaVersion: string;
  /** The fact catalogue versions the pack was written against: a range such as ">=1.0 <2". */
  facts: string;
  criteria: unknown[];
}

export type PackReport =
  /** The pack could be read: `accepted` apply, `rejected` are listed (and disabled) with every reason. */
  | { ok: true; accepted: Criterion[]; rejected: ValidationIssue[] }
  /** The pack itself is unusable (not an object, wrong schema major, too many criteria): nothing applies. */
  | { ok: false; issues: ValidationIssue[] };

const SEMVER = /^\d+\.\d+\.\d+$/;
const packIssue = (path: string, message: string): ValidationIssue => ({ criterionId: '(pack)', path, message });

export function validatePack(raw: unknown, catalogue?: Catalogue): PackReport {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, issues: [packIssue('', 'a pack must be a JSON object')] };
  const p = raw as Record<string, unknown>;
  const issues: ValidationIssue[] = [];
  if (typeof p['packVersion'] !== 'string' || !SEMVER.test(p['packVersion'])) issues.push(packIssue('packVersion', 'must be a semver such as "1.0.0"'));
  if (typeof p['schemaVersion'] !== 'string' || !SEMVER.test(p['schemaVersion'])) issues.push(packIssue('schemaVersion', 'must be a semver such as "1.0.0"'));
  else if (p['schemaVersion'].split('.')[0] !== CRITERIA_SCHEMA_VERSION.split('.')[0]) issues.push(packIssue('schemaVersion', `is ${p['schemaVersion']}; this app reads criteria schema ${CRITERIA_SCHEMA_VERSION.split('.')[0]}.x`));
  if (typeof p['facts'] !== 'string' || p['facts'].trim() === '') issues.push(packIssue('facts', 'must name the fact catalogue versions the pack was written for, such as ">=1.0 <2"'));
  const list = p['criteria'];
  if (!Array.isArray(list)) issues.push(packIssue('criteria', 'must be a list of criteria'));
  else if (list.length > LIMITS.criteriaPerPack) issues.push(packIssue('criteria', `has ${list.length} criteria; the limit is ${LIMITS.criteriaPerPack}`));
  if (issues.length > 0 || !Array.isArray(list)) return { ok: false, issues };

  const accepted: Criterion[] = [];
  const rejected: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const c of list) {
    const found = validateCriterion(c, catalogue);
    const id = (c as { id?: unknown } | null)?.id;
    if (found.length === 0 && typeof id === 'string' && seen.has(id)) found.push({ criterionId: id, path: 'id', message: 'is used by an earlier criterion in this pack' });
    if (found.length > 0) rejected.push(...found);
    else {
      seen.add((c as Criterion).id);
      accepted.push(c as Criterion);
    }
  }
  return { ok: true, accepted, rejected };
}

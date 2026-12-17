// The criteria schema and its validator (ADR-0014, F00 T033). This is what any criterion in any pack must satisfy before it is
// stored or evaluated: the envelope, the size limits, a `when` of known shape, a closed `then` per kind that can never post,
// approve or merge, and no ai.* fact where the ai origin is quarantined. Whether a fact or an operator exists is the fact
// catalogue's answer (F17, the evaluation engine): pass `catalogue` and it is checked here too, leave it out and it is not.
// Pure: no I/O, no clock, no settings.

import { CRITERIA_SCHEMA_VERSION, type Criterion, type CriterionKind, type ValidationIssue } from '@prdash/contracts';

export const CRITERION_KINDS: readonly CriterionKind[] = ['view', 'group', 'urgency', 'auto-review', 'risk-tier', 'fast-path', 'bulk-prefilter', 'agent-detector', 'ranking-flag'];
/** Kinds in which an ai.* fact is refused: AI may raise attention, never lower risk or widen what can be skipped (principle II). */
export const AI_QUARANTINED: readonly CriterionKind[] = ['risk-tier', 'fast-path', 'bulk-prefilter', 'agent-detector'];
export const LIMITS = { depth: 8, nodes: 64, criteriaPerPack: 200 } as const;
/** Nothing a criterion produces can write to a platform: these keys are refused in any `then`, whatever the kind. */
export const WRITE_KEYS: readonly string[] = ['post', 'approve', 'merge', 'comment', 'vote', 'setReviewers', 'setAssignee', 'setLabels', 'close', 'rerunChecks'];
export const URGENCIES = ['now', 'today', 'soon'] as const;
export const RISK_TIERS = ['high', 'medium', 'low'] as const;
export const SORTS = ['score', 'age', 'size'] as const;

/** What a deployment of the engine knows: the fact ids in the catalogue and the operators registered. Optional everywhere. */
export interface Catalogue {
  facts: ReadonlySet<string>;
  ops: ReadonlySet<string>;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const SEMVER = /^\d+\.\d+\.\d+$/;
const ID = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;
const PARAM_TYPES = ['integer', 'number', 'string', 'boolean', 'string[]'];
const DURATION_UNITS = ['minutes', 'hours', 'days', 'businessDays'];

/** The keys each kind's `then` may hold, with what each must be. A kind that is absent has no `then`. */
type ThenRule = (value: unknown) => string | null;
const oneOf = (allowed: readonly string[]): ThenRule => (v) => (typeof v === 'string' && allowed.includes(v) ? null : `must be one of ${allowed.join(', ')}`);
const str: ThenRule = (v) => (text(v) ? null : 'must be a non-empty string');
const int: ThenRule = (v) => (Number.isInteger(v) ? null : 'must be a whole number');
const THEN: Partial<Record<CriterionKind, Record<string, ThenRule>>> = {
  view: { section: str, order: int, sort: oneOf(SORTS), locked: (v) => (typeof v === 'boolean' ? null : 'must be true or false') },
  group: { by: str },
  urgency: { urgency: oneOf(URGENCIES), chip: str },
  'auto-review': {
    review: (v) => (isRec(v) && text(v['model']) && text(v['preset']) && Object.keys(v).every((k) => k === 'model' || k === 'preset') ? null : 'must be { model, preset }'),
    backfill: (v) => (v === false ? null : 'must be false: an auto-review rule only queues a run, and backfill is off unless the user opts in'),
  },
  'risk-tier': { tier: oneOf(RISK_TIERS), rule: str },
  'agent-detector': { agent: str, type: oneOf(['agent', 'bot']), confidence: (v) => (typeof v === 'number' && v > 0 && v <= 1 ? null : 'must be a number above 0 and at most 1') },
  'ranking-flag': { points: (v) => (typeof v === 'number' && Number.isFinite(v) ? null : 'must be a finite number') },
};
/** Kinds whose `then` must name these keys: a view without a section is nowhere, a tier without a tier is nothing. */
const THEN_REQUIRED: Partial<Record<CriterionKind, readonly string[]>> = { view: ['section'], group: ['by'], urgency: ['urgency'], 'auto-review': ['review'], 'risk-tier': ['tier'], 'agent-detector': ['agent', 'confidence'], 'ranking-flag': ['points'] };

interface Walk { nodes: number; depth: number; facts: string[]; params: string[]; issues: { path: string; message: string; floor?: string }[] }

function walkValue(v: unknown, at: string, w: Walk): void {
  if (!isRec(v)) return; // a literal
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === 'param') {
    if (text(v['param'])) w.params.push(v['param']);
    else w.issues.push({ path: at, message: 'param must name a parameter' });
  } else if (keys.length === 1 && keys[0] === 'setting') {
    if (!text(v['setting'])) w.issues.push({ path: at, message: 'setting must name a setting key' });
  } else if (keys.includes('duration')) {
    const d = v['duration'];
    if (isRec(d) && Object.keys(d).length === 1 && text(d['param'])) w.params.push(d['param']);
    else if (typeof d !== 'number' || !(d >= 0)) w.issues.push({ path: at, message: 'duration must be a number of units from 0, or { param }' });
    if (!DURATION_UNITS.includes(v['unit'] as string)) w.issues.push({ path: at, message: `unit must be one of ${DURATION_UNITS.join(', ')}` });
  } else w.issues.push({ path: at, message: 'a value is a literal, { param }, { setting } or { duration, unit }' });
}

function walk(c: unknown, depth: number, w: Walk, at: string, catalogue: Catalogue | undefined): void {
  w.nodes += 1;
  w.depth = Math.max(w.depth, depth);
  if (!isRec(c)) return void w.issues.push({ path: at, message: 'must be a condition object' });
  if ('all' in c || 'any' in c) {
    const key = 'all' in c ? 'all' : 'any';
    const list = c[key];
    if (!Array.isArray(list) || list.length === 0) w.issues.push({ path: `${at}.${key}`, message: `${key} needs a non-empty list` });
    else list.forEach((child, i) => walk(child, depth + 1, w, `${at}.${key}[${i}]`, catalogue));
  } else if ('not' in c || 'anyFile' in c || 'allFiles' in c || 'noFile' in c) {
    const key = ['not', 'anyFile', 'allFiles', 'noFile'].find((k) => k in c) as string;
    walk(c[key], depth + 1, w, `${at}.${key}`, catalogue);
  } else if ('fact' in c) {
    if (!text(c['fact'])) w.issues.push({ path: `${at}.fact`, message: 'must be a fact id' });
    else {
      w.facts.push(c['fact']);
      if (catalogue && !catalogue.facts.has(c['fact'])) w.issues.push({ path: `${at}.fact`, message: `"${c['fact']}" is not in the fact catalogue` });
    }
    if (!text(c['op'])) w.issues.push({ path: `${at}.op`, message: 'must be an operator' });
    else if (catalogue && !catalogue.ops.has(c['op'])) w.issues.push({ path: `${at}.op`, message: `"${c['op']}" is not a registered operator` });
    if (!('value' in c)) w.issues.push({ path: `${at}.value`, message: 'is required' });
    else {
      walkValue(c['value'], `${at}.value`, w);
      if (Array.isArray(c['value'])) c['value'].forEach((x, i) => walkValue(x, `${at}.value[${i}]`, w));
    }
  } else w.issues.push({ path: at, message: 'is not all, any, not, a file quantifier or a fact test' });
}

/** The fact ids a criterion's `when` reads, once each: what F17's index from fact to criteria is built from. */
export function factsUsed(c: Pick<Criterion, 'when'>): string[] {
  const out = new Set<string>();
  const visit = (n: unknown): void => {
    if (!isRec(n)) return;
    for (const k of ['all', 'any'] as const) if (Array.isArray(n[k])) n[k].forEach(visit);
    for (const k of ['not', 'anyFile', 'allFiles', 'noFile']) visit(n[k]);
    if (text(n['fact'])) out.add(n['fact']);
  };
  visit(c.when);
  return [...out].sort();
}

/** Every reason a criterion may not be stored or evaluated, with where in it each one is; empty when it is valid. */
export function validateCriterion(raw: unknown, catalogue?: Catalogue): ValidationIssue[] {
  const id = isRec(raw) && text(raw['id']) ? raw['id'] : '(no id)';
  const out: ValidationIssue[] = [];
  const add = (path: string, message: string, floor?: string): void => void out.push({ criterionId: id, path, message, ...(floor === undefined ? {} : { floor }) });
  if (!isRec(raw)) return [{ criterionId: id, path: '', message: 'a criterion must be an object' }];

  const major = (v: string): string => v.split('.')[0] as string;
  if (typeof raw['schemaVersion'] !== 'string' || !SEMVER.test(raw['schemaVersion'])) add('schemaVersion', 'must be a semver such as "1.0.0"');
  else if (major(raw['schemaVersion']) !== major(CRITERIA_SCHEMA_VERSION)) add('schemaVersion', `is ${raw['schemaVersion']}; this app reads criteria schema ${major(CRITERIA_SCHEMA_VERSION)}.x`);
  if (!text(raw['id']) || !ID.test(raw['id'])) add('id', 'must look like "<kind>.<name>", lower-case with dots and dashes');
  const kind = raw['kind'] as CriterionKind;
  if (!CRITERION_KINDS.includes(kind)) add('kind', `must be one of ${CRITERION_KINDS.join(', ')}`);
  if (!Number.isInteger(raw['version']) || (raw['version'] as number) < 1) add('version', 'must be a whole number from 1');
  if (!text(raw['label'])) add('label', 'must be a non-empty string');
  if (raw['description'] !== undefined && typeof raw['description'] !== 'string') add('description', 'must be a string');
  if (raw['group'] !== undefined && !text(raw['group'])) add('group', 'must be a non-empty string');
  if (typeof raw['enabled'] !== 'boolean') add('enabled', 'must be true or false');

  const declared = new Set<string>();
  const params = raw['params'];
  if (params !== undefined) {
    if (!isRec(params)) add('params', 'must be an object of named parameters');
    else {
      for (const [name, p] of Object.entries(params)) {
        const at = `params.${name}`;
        if (!isRec(p)) { add(at, 'must be { type, default }'); continue; }
        declared.add(name);
        if (!PARAM_TYPES.includes(p['type'] as string)) add(`${at}.type`, `must be one of ${PARAM_TYPES.join(', ')}`);
        if (!('default' in p)) add(`${at}.default`, 'is required');
        for (const bound of ['min', 'max'] as const) if (p[bound] !== undefined && typeof p[bound] !== 'number') add(`${at}.${bound}`, 'must be a number');
        if (p['enum'] !== undefined && (!Array.isArray(p['enum']) || p['enum'].length === 0)) add(`${at}.enum`, 'must be a non-empty list');
        if (typeof p['min'] === 'number' && typeof p['default'] === 'number' && p['default'] < p['min']) add(`${at}.default`, `is below min ${p['min']}`);
        if (typeof p['max'] === 'number' && typeof p['default'] === 'number' && p['default'] > p['max']) add(`${at}.default`, `is above max ${p['max']}`);
      }
    }
  }

  const w: Walk = { nodes: 0, depth: 0, facts: [], params: [], issues: [] };
  walk(raw['when'], 1, w, 'when', catalogue);
  for (const i of w.issues) add(i.path, i.message, i.floor);
  for (const p of new Set(w.params)) if (!declared.has(p)) add('when', `uses parameter "${p}" that params does not declare`);
  if (w.nodes > LIMITS.nodes) add('when', `has ${w.nodes} nodes; the limit is ${LIMITS.nodes}`);
  if (w.depth > LIMITS.depth) add('when', `is ${w.depth} deep; the limit is ${LIMITS.depth}`);
  const usesAi = w.facts.filter((f) => f.startsWith('ai.'));
  if (AI_QUARANTINED.includes(kind)) for (const f of usesAi) add('when', `a ${kind} criterion may not use the ai fact "${f}": AI can raise attention, never lower risk`, 'ai-quarantine');

  const on = raw['on'];
  if (kind === 'auto-review') {
    if (!Array.isArray(on) || on.length === 0 || !on.every(text)) add('on', 'an auto-review criterion needs the event kinds that trigger it');
  } else if (on !== undefined) add('on', 'is only for an auto-review criterion');

  const then = raw['then'];
  const rules = THEN[kind];
  if (then === undefined) {
    for (const k of THEN_REQUIRED[kind] ?? []) add(`then.${k}`, 'is required');
  } else if (!isRec(then)) add('then', 'must be an object');
  else {
    if (rules === undefined && CRITERION_KINDS.includes(kind)) add('then', `a ${kind} criterion has no then`);
    for (const [k, v] of Object.entries(then)) {
      if (WRITE_KEYS.includes(k)) add(`then.${k}`, 'is refused: no criterion can post, approve, merge or change reviewers', 'no-write');
      else if (rules?.[k] === undefined) { if (rules !== undefined) add(`then.${k}`, `is not part of the ${kind} schema (allowed: ${Object.keys(rules).join(', ')})`); }
      else {
        const why = rules[k]?.(v);
        if (why) add(`then.${k}`, why, k === 'backfill' ? 'no-backfill' : undefined);
      }
    }
    for (const k of THEN_REQUIRED[kind] ?? []) if (!(k in then)) add(`then.${k}`, 'is required');
    // An AI-driven flag may only raise (principle II): a negative contribution from an ai fact would lower a PR below where it was.
    if (kind === 'ranking-flag' && usesAi.length > 0 && typeof then['points'] === 'number' && then['points'] < 0) add('then.points', 'a criterion that uses an ai fact may only raise: points must not be below zero', 'ai-raise-only');
  }
  return out;
}

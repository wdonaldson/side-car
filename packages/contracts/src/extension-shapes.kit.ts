// Shape checks for the extension-point kits (F00 T027, T028). Each returns the problems it found, in the words a failing kit
// prints, and nothing when the shape is right. They check what the host can rely on (an explanation with text, a finite score,
// a closed set of kinds), not what an implementation happens to compute. Imported only by kits and their tests, never by the barrel.

import { redactString } from '@prdash/core';
import type { CriterionKind, FactType } from './criteria.js';
import type { ScopeLevel } from './settings.js';

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** "Why?" answers come from one path (ADR-0013): text for the UI, no token-shaped value in it. */
export function explanationProblems(why: unknown, at: string): string[] {
  if (!isRec(why)) return [`${at} must be an explanation, { text, data? }`];
  const out: string[] = [];
  if (!text(why['text'])) out.push(`${at}.text must be a non-empty string`);
  else if (redactString(why['text']) !== why['text']) out.push(`${at}.text holds a token-shaped value`);
  if (why['data'] !== undefined && !isRec(why['data'])) out.push(`${at}.data must be an object`);
  return out;
}

/** What a ranking signal returns for one PR: nothing, or points with a reason. An AI signal may only raise (principle II). */
export function rankingScoreProblems(score: unknown, usesAi: boolean): string[] {
  if (score === null) return [];
  if (!isRec(score)) return ['score must be null or { points, why }'];
  const out: string[] = [];
  const points = score['points'];
  if (typeof points !== 'number' || !Number.isFinite(points)) out.push('score.points must be a finite number');
  else if (usesAi && points < 0) out.push('an AI signal (usesAi) may only raise: score.points must not be below zero');
  return [...out, ...explanationProblems(score['why'], 'score.why')];
}

/** What a Focus reason returns for one PR: nothing, or a reason and the card line it adds. */
export function focusApplyProblems(result: unknown): string[] {
  if (result === null) return [];
  if (!isRec(result)) return ['applies() must return null or { why, card }'];
  const out = explanationProblems(result['why'], 'why');
  if (!text(result['card'])) out.push('card must be a non-empty string');
  else if (redactString(result['card']) !== result['card']) out.push('card holds a token-shaped value');
  return out;
}

/** The fixed parts of a notification channel: opt-in, and every destination named with its purpose. */
export function channelProblems(c: { defaultOn: unknown; destinations: unknown }): string[] {
  const out: string[] = [];
  if (c.defaultOn !== false) out.push('defaultOn must be false: every channel is opt-in (principle VIII)');
  if (!Array.isArray(c.destinations)) return [...out, 'destinations must be an array ([] for desktop and in-app)'];
  c.destinations.forEach((d: unknown, i) => {
    if (!isRec(d) || !text(d['host']) || !text(d['purpose'])) out.push(`destinations[${i}] must have a host and a purpose`);
  });
  return out;
}

const URGENCIES = ['now', 'today', 'soon'];
/** A system alert: urgency from the closed set, an id, a reason. */
export function alertProblems(alerts: unknown): string[] {
  if (!Array.isArray(alerts)) return ['alerts() must resolve to an array'];
  const out: string[] = [];
  const ids = new Set<string>();
  alerts.forEach((a: unknown, i) => {
    const at = `alerts[${i}]`;
    if (!isRec(a)) return void out.push(`${at} must be an object`);
    if (!text(a['id'])) out.push(`${at}.id must be a non-empty string`);
    else if (ids.has(a['id'])) out.push(`${at}.id "${a['id']}" is listed twice`);
    else ids.add(a['id']);
    if (!URGENCIES.includes(a['urgency'] as string)) out.push(`${at}.urgency must be one of ${URGENCIES.join(', ')}`);
    out.push(...explanationProblems(a['why'], `${at}.why`));
  });
  return out;
}

const FACT_TYPES: readonly FactType[] = ['bool', 'int', 'duration', 'ratio', 'enum', 'string', 'string[]', 'ref', 'ref[]', 'file-list'];
const FACT_ORIGINS = ['platform', 'derived', 'criteria', 'ai'];
const PLATFORMS = ['github', 'ado'];
export const FACT_TYPE_LIST = FACT_TYPES;

/** One fact in the catalogue. */
export function factDefinitionProblems(f: unknown, at: string): string[] {
  if (!isRec(f)) return [`${at} must be an object`];
  const out: string[] = [];
  if (!text(f['id']) || !/^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*$/.test(f['id'])) out.push(`${at}.id must look like "size.linesChanged" or "platform"`);
  if (!FACT_TYPES.includes(f['type'] as FactType)) out.push(`${at}.type must be one of ${FACT_TYPES.join(', ')}`);
  if (f['type'] === 'enum' && !(Array.isArray(f['enumValues']) && f['enumValues'].length > 0)) out.push(`${at}.enumValues must list the values of an enum fact`);
  if (f['type'] !== 'enum' && f['enumValues'] !== undefined) out.push(`${at}.enumValues is only for an enum fact`);
  for (const k of ['label', 'description', 'section']) if (!text(f[k])) out.push(`${at}.${k} must be a non-empty string`);
  if (!('example' in f)) out.push(`${at}.example is required`);
  if (!FACT_ORIGINS.includes(f['origin'] as string)) out.push(`${at}.origin must be one of ${FACT_ORIGINS.join(', ')}`);
  if (![0, 1, 2, 3, 4].includes(f['stratum'] as number)) out.push(`${at}.stratum must be 0 to 4`);
  if (typeof f['viewerRelative'] !== 'boolean') out.push(`${at}.viewerRelative must be a boolean`);
  if (!Array.isArray(f['platforms']) || f['platforms'].length === 0 || !f['platforms'].every((p) => PLATFORMS.includes(p as string))) out.push(`${at}.platforms must list github and/or ado`);
  if (f['origin'] === 'ai' && typeof f['id'] === 'string' && !f['id'].startsWith('ai.')) out.push(`${at}: an ai-origin fact must be named ai.* so the validator can quarantine it`);
  return out;
}

const TRI = [true, false, 'unknown'];
export const isTri = (v: unknown): boolean => TRI.includes(v as never);

/** The fixed parts of a criteria operator. */
export function operatorProblems(o: { op: unknown; appliesTo: unknown; template: unknown }): string[] {
  const out: string[] = [];
  if (!text(o.op) || !/^[a-z][A-Za-z0-9]*$/.test(o.op)) out.push('op must be a short name such as "eq" or "allFiles"');
  if (!Array.isArray(o.appliesTo) || o.appliesTo.length === 0 || !o.appliesTo.every((t) => FACT_TYPES.includes(t as FactType))) out.push(`appliesTo must list fact types from ${FACT_TYPES.join(', ')}`);
  if (!text(o.template)) out.push('template must be a non-empty explanation string');
  else if (!o.template.includes('{label}')) out.push('template must name the fact with {label}');
  return out;
}

const SCOPES: readonly ScopeLevel[] = ['global', 'source', 'org', 'repo'];
const COMBINES = ['nearest', 'min', 'merge-by-id'];
/** The parts of a setting definition that are not its schema: key shape, scope, combine, provenance. */
export function settingDefinitionProblems(d: unknown): string[] {
  if (!isRec(d)) return ['a setting definition must be an object'];
  const out: string[] = [];
  const key = d['key'];
  if (!text(key) || !/^[a-z][a-z0-9-]*\.[A-Za-z][A-Za-z0-9.]*$/.test(key)) out.push(`key "${String(key)}" must look like "<section>.<name>", for example "agent-runner.dailySpendMicros"`);
  if (!SCOPES.includes(d['minScope'] as ScopeLevel)) out.push(`minScope must be one of ${SCOPES.join(', ')}`);
  if (typeof d['globalOnly'] !== 'boolean') out.push('globalOnly must be a boolean');
  else if (d['globalOnly'] && d['minScope'] !== 'global') out.push('a globalOnly setting must have minScope "global"');
  if (!COMBINES.includes(d['combine'] as string)) out.push(`combine must be one of ${COMBINES.join(', ')}`);
  if (!text(d['tab'])) out.push('tab must name the Settings tab that hosts the key');
  if (!text(d['since']) || !/^\d+\.\d+\.\d+/.test(d['since'])) out.push('since must be the app version that added the key');
  if (d['secretRef'] === true && typeof d['default'] === 'string' && d['default'] !== '') out.push('a secretRef setting holds a reference, never a secret: its default must be empty');
  return out;
}

const KINDS: readonly CriterionKind[] = ['view', 'group', 'urgency', 'auto-review', 'risk-tier', 'fast-path', 'bulk-prefilter', 'agent-detector', 'ranking-flag'];
/** Kinds in which an ai.* fact is refused: the ai origin is quarantined (ADR-0014). */
export const AI_QUARANTINED: readonly CriterionKind[] = ['risk-tier', 'fast-path', 'bulk-prefilter', 'agent-detector'];
const MAX_DEPTH = 8;
const MAX_NODES = 64;
const WRITE_KEYS = ['post', 'approve', 'merge', 'comment', 'vote', 'setReviewers', 'setAssignee', 'setLabels', 'close', 'rerunChecks'];
const THEN_KEYS: Partial<Record<CriterionKind, readonly string[]>> = { urgency: ['urgency', 'chip'], 'auto-review': ['review', 'backfill'] };

/** Walks a condition, counting nodes and depth and collecting the facts it names. */
function walk(c: unknown, depth: number, acc: { nodes: number; maxDepth: number; facts: string[]; problems: string[] }, at: string): void {
  acc.nodes += 1;
  acc.maxDepth = Math.max(acc.maxDepth, depth);
  if (!isRec(c)) return void acc.problems.push(`${at} must be a condition object`);
  const keys = Object.keys(c);
  if ('all' in c || 'any' in c) {
    const list = c['all'] ?? c['any'];
    if (!Array.isArray(list) || list.length === 0) acc.problems.push(`${at}: all and any need a non-empty list`);
    else list.forEach((child, i) => walk(child, depth + 1, acc, `${at}.${'all' in c ? 'all' : 'any'}[${i}]`));
  } else if ('not' in c || 'anyFile' in c || 'allFiles' in c || 'noFile' in c) {
    walk(c['not'] ?? c['anyFile'] ?? c['allFiles'] ?? c['noFile'], depth + 1, acc, `${at}.${keys[0] ?? ''}`);
  } else if ('fact' in c) {
    if (!text(c['fact'])) acc.problems.push(`${at}.fact must be a fact id`);
    else acc.facts.push(c['fact']);
    if (!text(c['op'])) acc.problems.push(`${at}.op must be an operator`);
    if (!('value' in c)) acc.problems.push(`${at}.value is required`);
  } else acc.problems.push(`${at} is not all, any, not, a file quantifier or a fact test`);
}

/**
 * The envelope and the safety rules of a criterion (ADR-0014): kind, versions, size limits, a `when` of known shape, a
 * closed `then` per kind that can never post, approve or merge, and no ai.* fact where the ai origin is quarantined.
 * Whether its facts and operators exist is the engine's check (F17); this is what any criterion, in any pack, must satisfy.
 */
export function criterionProblems(c: unknown): string[] {
  if (!isRec(c)) return ['a criterion must be an object'];
  const out: string[] = [];
  const kind = c['kind'] as CriterionKind;
  if (!text(c['schemaVersion']) || !/^\d+\.\d+\.\d+$/.test(c['schemaVersion'])) out.push('schemaVersion must be a semver such as "1.0.0"');
  if (!text(c['id'])) out.push('id must be a non-empty string');
  if (!KINDS.includes(kind)) out.push(`kind must be one of ${KINDS.join(', ')}`);
  if (!Number.isInteger(c['version']) || (c['version'] as number) < 1) out.push('version must be a whole number from 1');
  if (!text(c['label'])) out.push('label must be a non-empty string');
  if (typeof c['enabled'] !== 'boolean') out.push('enabled must be a boolean');

  const acc = { nodes: 0, maxDepth: 0, facts: [] as string[], problems: [] as string[] };
  walk(c['when'], 1, acc, 'when');
  out.push(...acc.problems);
  if (acc.nodes > MAX_NODES) out.push(`when has ${acc.nodes} nodes; the limit is ${MAX_NODES}`);
  if (acc.maxDepth > MAX_DEPTH) out.push(`when is ${acc.maxDepth} deep; the limit is ${MAX_DEPTH}`);
  if (AI_QUARANTINED.includes(kind)) {
    for (const f of acc.facts.filter((f) => f.startsWith('ai.'))) out.push(`a ${kind} criterion may not use the ai fact "${f}": the ai origin is quarantined`);
  }

  const on = c['on'];
  if (kind === 'auto-review') {
    if (!Array.isArray(on) || on.length === 0 || !on.every(text)) out.push('an auto-review criterion needs `on`: the event kinds that trigger it');
  } else if (on !== undefined) out.push('`on` is only for an auto-review criterion');

  const then = c['then'];
  if (then !== undefined) {
    if (!isRec(then)) out.push('then must be an object');
    else {
      for (const k of Object.keys(then)) {
        if (WRITE_KEYS.includes(k)) out.push(`then.${k} is refused: no criterion can post, approve, merge or change reviewers`);
        else if (!(THEN_KEYS[kind] ?? []).includes(k)) out.push(`then.${k} is not part of the ${kind} schema${THEN_KEYS[kind] === undefined ? ' (this kind has no then)' : ` (allowed: ${(THEN_KEYS[kind] ?? []).join(', ')})`}`);
      }
      if (kind === 'urgency' && 'urgency' in then && !URGENCIES.includes(then['urgency'] as string)) out.push(`then.urgency must be one of ${URGENCIES.join(', ')}`);
      if (kind === 'auto-review' && 'backfill' in then && then['backfill'] !== false) out.push('then.backfill must be false: an auto-review rule only queues a run, and backfill is off');
    }
  }
  return out;
}

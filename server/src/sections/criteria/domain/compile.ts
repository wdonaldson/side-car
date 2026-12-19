// The compiler (ADR-0014, F17 T003). `compile` turns a validated criterion and the values its references resolve to for one
// scope into a tree of closures, once: `{ param }`, `{ setting }` and `{ duration }` values are resolved here, operators are
// compiled once (a glob once, not once per PR), and evaluation is then a walk over the tree with no allocation per PR.
// The compiler caches by (id, version, scope, resolved values), so a second call returns the same compiled criterion.
// Pure: no settings read happens here. The caller (the service) reads `{ setting }` values through the resolver and passes them in.

import type { Condition, Criterion, ScopeRef, Tri, ValidationIssue } from '@prdash/contracts';
import { factsUsed } from './schema.js';
import { operator } from './operators.js';

const HOUR = 3_600_000;
const UNITS_MS: Record<string, number> = { minutes: 60_000, hours: HOUR, days: 24 * HOUR };
/** A business day in the default business hours (09:00 to 17:00). The caller passes the user's own from the time model. */
export const DEFAULT_BUSINESS_DAY_MS = 8 * HOUR;

export interface CompileContext {
  /** Values for the criterion's own `params`, overriding their defaults (a scope's override). */
  params?: Readonly<Record<string, unknown>>;
  /** What each `{ setting }` the criterion names resolved to at this scope. A key that is absent is unresolved: its test is `unknown`. */
  settings?: Readonly<Record<string, unknown>>;
  businessDayMs?: number;
}

/** A criterion that cannot be compiled: an unregistered operator, a value the operator refuses, a parameter out of range. */
export class CompileError extends Error {
  constructor(readonly issues: ValidationIssue[]) {
    super(issues.map((i) => `${i.criterionId} ${i.path}: ${i.message}`).join('; '));
    this.name = 'CompileError';
  }
}

export type Node =
  | { kind: 'all' | 'any'; path: string; children: Node[] }
  | { kind: 'not'; path: string; child: Node }
  | { kind: 'file'; q: 'anyFile' | 'allFiles' | 'noFile'; path: string; child: Node }
  | { kind: 'fact'; path: string; fact: string; op: string; /** What the criterion wrote. */ written: unknown; /** What it resolved to; undefined when unresolved. */ value: unknown; unresolved?: string; test: (fact: unknown) => Tri };

export interface Compiled {
  id: string;
  version: number;
  scope: ScopeRef;
  factsUsed: ReadonlySet<string>;
  root: Node;
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const UNRESOLVED = Symbol('unresolved');

const PARAM_OK: Record<string, (v: unknown) => boolean> = {
  integer: Number.isInteger,
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  string: (v) => typeof v === 'string',
  boolean: (v) => typeof v === 'boolean',
  'string[]': (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
};

function paramValues(c: Criterion, ctx: CompileContext, issues: ValidationIssue[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(c.params ?? {})) {
    const v = ctx.params !== undefined && name in ctx.params ? ctx.params[name] : def.default;
    const bad = (m: string): void => void issues.push({ criterionId: c.id, path: `params.${name}`, message: m });
    if (!(PARAM_OK[def.type]?.(v) ?? false)) bad(`must be ${def.type}`);
    else if (typeof v === 'number' && ((def.min !== undefined && v < def.min) || (def.max !== undefined && v > def.max))) bad(`must be between ${def.min ?? '-∞'} and ${def.max ?? '∞'}`);
    else if (def.enum !== undefined && !def.enum.includes(v)) bad(`must be one of ${def.enum.join(', ')}`);
    out[name] = v;
  }
  return out;
}

export function compile(c: Criterion, scope: ScopeRef, ctx: CompileContext = {}): Compiled {
  const issues: ValidationIssue[] = [];
  const params = paramValues(c, ctx, issues);
  const businessDayMs = ctx.businessDayMs ?? DEFAULT_BUSINESS_DAY_MS;
  const issue = (path: string, message: string): void => void issues.push({ criterionId: c.id, path, message });

  const resolve = (v: unknown, path: string): unknown => {
    if (Array.isArray(v)) return v.map((x, i) => resolve(x, `${path}[${i}]`));
    if (!isRec(v)) return v;
    const keys = Object.keys(v);
    if (keys.length === 1 && keys[0] === 'param') {
      const name = String(v['param']);
      if (!(name in params)) {
        issue(path, `uses the parameter "${name}", which the criterion does not declare`);
        return undefined;
      }
      return params[name];
    }
    if (keys.length === 1 && keys[0] === 'setting') {
      const key = String(v['setting']);
      return ctx.settings !== undefined && key in ctx.settings ? ctx.settings[key] : UNRESOLVED;
    }
    if ('duration' in v) {
      const n = isRec(v['duration']) ? params[String(v['duration']['param'])] : v['duration'];
      const unit = String(v['unit']);
      if (typeof n !== 'number' || !(n >= 0)) {
        issue(path, 'duration must resolve to a number of units from 0');
        return undefined;
      }
      return n * (unit === 'businessDays' ? businessDayMs : (UNITS_MS[unit] ?? NaN));
    }
    return v;
  };

  const build = (cond: Condition, path: string): Node => {
    const r = cond as unknown as Record<string, unknown>;
    if ('all' in r || 'any' in r) {
      const kind = 'all' in r ? 'all' : 'any';
      const list = r[kind] as Condition[];
      return { kind, path, children: list.map((x, i) => build(x, `${path}.${kind}[${i}]`)) };
    }
    if ('not' in r) return { kind: 'not', path, child: build(r['not'] as Condition, `${path}.not`) };
    for (const q of ['anyFile', 'allFiles', 'noFile'] as const) if (q in r) return { kind: 'file', q, path, child: build(r[q] as Condition, `${path}.${q}`) };
    const fact = String(r['fact']);
    const op = String(r['op']);
    const written = r['value'];
    const value = resolve(written, `${path}.value`);
    const o = operator(op);
    if (o === undefined) {
      issue(`${path}.op`, `"${op}" is not a registered operator`);
      return { kind: 'fact', path, fact, op, written, value, test: () => 'unknown' };
    }
    if (value === UNRESOLVED || (Array.isArray(value) && value.includes(UNRESOLVED))) {
      return { kind: 'fact', path, fact, op, written, value: undefined, unresolved: String(isRec(written) ? written['setting'] : ''), test: () => 'unknown' };
    }
    try {
      return { kind: 'fact', path, fact, op, written, value, test: o.compile(value) };
    } catch (e) {
      issue(`${path}.value`, e instanceof Error ? e.message : String(e));
      return { kind: 'fact', path, fact, op, written, value, test: () => 'unknown' };
    }
  };

  const root = build(c.when, 'when');
  if (issues.length > 0) throw new CompileError(issues);
  return { id: c.id, version: c.version, scope, factsUsed: new Set(factsUsed(c)), root };
}

/** A compiled criterion is kept by what it says as well as by its id and version: a draft the editor previews carries the id and version of the criterion in force, and must never be served as it, or serve it. */
const MAX_KEPT = 2000;

/** The compiler with its cache: one compiled criterion per (id, version, scope, resolved references, condition). The oldest is dropped past `MAX_KEPT`, so previewing drafts cannot grow it without end. */
export function createCompiler(): { compile(c: Criterion, scope: ScopeRef, ctx?: CompileContext): Compiled; size(): number; clear(): void } {
  const cache = new Map<string, Compiled>();
  return {
    compile(c, scope, ctx = {}) {
      const key = `${c.id}@${c.version}@${scope.level}:${scope.key}@${JSON.stringify([ctx.params ?? null, ctx.settings ?? null, ctx.businessDayMs ?? null, c.when, c.params ?? null])}`;
      let hit = cache.get(key);
      if (hit === undefined) {
        hit = compile(c, scope, ctx);
        cache.set(key, hit);
        if (cache.size > MAX_KEPT) cache.delete(cache.keys().next().value as string);
      }
      return hit;
    },
    size: () => cache.size,
    clear: () => cache.clear(),
  };
}


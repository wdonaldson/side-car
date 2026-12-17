// The `criteria` setting (ADR-0014, F17 T008): criteria are a settings collection, merged by id down the scope tree, so a repo
// can carry its own copy of a criterion and every other repo keeps the default. `registerCriteriaSettings` defines the key with
// the built-in pack as its default (validated first: an invalid built-in stops the start). `resolveCriteria` returns the merged
// set for a scope through the resolver only, with each item's provenance; a stored criterion that no longer validates comes back
// disabled with its reasons, so one bad item never stops the rest.
//
// Below Global a scope may change only `enabled` and `params` of a criterion (question 6): a repo that wants different logic
// makes its own custom criterion. `overrideProblems` is that rule, used when saving (T010) and again here so a row that breaks
// it (written by hand into the database) cannot change a criterion's logic.

import { Type } from '@sinclair/typebox';
import type { Criterion, Principal, ScopeRef, SettingsRegistry, SettingsResolver, ValidationIssue } from '@prdash/contracts';
import type { BuiltinPack } from './builtin.js';

export const CRITERIA_KEY = 'criteria.items';
export const CRITERION_ID_PATTERN = '^[a-z][a-z0-9-]*(\\.[a-z0-9][a-z0-9-]*)+$';

const Param = Type.Object({
  type: Type.String(),
  default: Type.Any(),
  min: Type.Optional(Type.Number()),
  max: Type.Optional(Type.Number()),
  enum: Type.Optional(Type.Array(Type.Any())),
});

/** The envelope of one item. The condition and the closed `then` are checked by the validator, which is the one that knows the catalogue. */
export const CriterionItemSchema = Type.Object({
  schemaVersion: Type.String(),
  id: Type.String({ pattern: CRITERION_ID_PATTERN, maxLength: 80 }),
  kind: Type.Union(['view', 'group', 'urgency', 'auto-review', 'risk-tier', 'fast-path', 'bulk-prefilter', 'agent-detector', 'ranking-flag'].map((k) => Type.Literal(k))),
  version: Type.Integer({ minimum: 1 }),
  label: Type.String({ minLength: 1, maxLength: 120 }),
  description: Type.Optional(Type.String({ maxLength: 500 })),
  group: Type.Optional(Type.String({ maxLength: 60 })),
  enabled: Type.Boolean(),
  on: Type.Optional(Type.Array(Type.String())),
  params: Type.Optional(Type.Record(Type.String(), Param)),
  when: Type.Any(),
  then: Type.Optional(Type.Record(Type.String(), Type.Any())),
});

export function registerCriteriaSettings(registry: SettingsRegistry, builtin: BuiltinPack): void {
  registry.define({
    key: CRITERIA_KEY,
    schema: Type.Array(CriterionItemSchema),
    default: builtin.criteria as never,
    combine: 'merge-by-id',
    minScope: 'repo',
    globalOnly: false,
    tab: 'Views and criteria',
    since: '0.1.0',
  });
}

export interface ResolvedCriterion {
  /** What applies at the scope: the item with the scope's `enabled` and `params` laid over it; disabled when it does not validate. */
  criterion: Criterion;
  /** The nearest scope that carries the item, or `default` when only the built-in pack does. */
  from: ScopeRef | 'default';
  /** Every scope that carries an override of it, nearest first. */
  overriddenAt: ScopeRef[];
  /** Why a stored criterion was returned disabled; empty when it is fine. */
  issues: ValidationIssue[];
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Why `override` may not stand over `base` below Global: it changed more than `enabled` and `params`. Empty when it may. */
export function overrideProblems(base: Criterion, override: Criterion): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  for (const k of ['kind', 'when', 'then', 'on', 'schemaVersion', 'label', 'description', 'group'] as const) {
    if (!same(base[k], override[k])) out.push({ criterionId: base.id, path: k, message: `a repo or org can change only whether ${base.id} is on and its parameters, not its ${k}; make a custom criterion for different logic` });
  }
  const baseNames = Object.keys(base.params ?? {}).sort().join();
  const overNames = Object.keys(override.params ?? {}).sort().join();
  if (baseNames !== overNames) out.push({ criterionId: base.id, path: 'params', message: 'an override cannot add or remove parameters' });
  else {
    for (const [name, def] of Object.entries(override.params ?? {})) {
      const b = base.params?.[name];
      if (b !== undefined && (b.type !== def.type || !same(b.min, def.min) || !same(b.max, def.max) || !same(b.enum, def.enum))) {
        out.push({ criterionId: base.id, path: `params.${name}`, message: 'an override can change a parameter\'s value, not its type or limits' });
      }
    }
  }
  return out;
}

export interface ResolveDeps {
  resolver: SettingsResolver;
  /** The engine's `validate`, so a criterion that no longer fits the catalogue is returned disabled. */
  validate: (c: Criterion) => ValidationIssue[];
}

/**
 * The criteria in force at a scope. Read only through the settings resolver: `explain` gives every layer's items, nearest
 * first, then the built-in defaults. The effective item starts from the one at Global (or the default) and takes only
 * `enabled` and `params` from each nearer layer. Its `version` is the built-in's plus every stored layer's, so any change at
 * any layer makes a new version and the compiler's cache is never stale.
 */
export async function resolveCriteria(deps: ResolveDeps, scope: ScopeRef, who: Principal): Promise<ResolvedCriterion[]> {
  const layers = (await deps.resolver.explain(CRITERIA_KEY, scope, who)).slice();
  const defaultsLayer = layers.pop();
  const defaults = (defaultsLayer?.value ?? []) as Criterion[];

  const byId = new Map<string, { item: Criterion; from: ScopeRef }[]>();
  for (const layer of layers) {
    if (layer.from === 'default') continue;
    const item = layer.value as Criterion;
    byId.set(item.id, [...(byId.get(item.id) ?? []), { item, from: layer.from }]);
  }

  const out: ResolvedCriterion[] = [];
  const ids = [...new Set([...defaults.map((d) => d.id), ...byId.keys()])];
  for (const id of ids) {
    const stored = byId.get(id) ?? [];
    const fromDefault = defaults.find((d) => d.id === id);
    // Farthest first: the base is the Global item when there is one, else the built-in.
    const farthest = [...stored].reverse();
    const baseLayer = farthest.find((l) => l.from.level === 'global');
    const base = baseLayer?.item ?? fromDefault;
    const nearer = farthest.filter((l) => l.from.level !== 'global');
    let effective: Criterion | undefined = base;
    // Every layer's version only grows, so the sum is a new number whenever anything at any layer changes (and the built-in's
    // version counts, so the first edit of a built-in is never the same number as the built-in). The compile cache is keyed on it.
    const version = (fromDefault?.version ?? 0) + stored.reduce((n, l) => n + l.item.version, 0);
    const issues: ValidationIssue[] = [];
    if (base === undefined) {
      // An item only below Global with nothing to override: a custom criterion that belongs to that scope.
      const first = nearer[0];
      if (first === undefined) continue;
      effective = first.item;
      for (const l of nearer.slice(1)) {
        issues.push(...overrideProblems(effective, l.item));
        effective = { ...effective, enabled: l.item.enabled, ...(l.item.params === undefined ? {} : { params: l.item.params }) };
      }
    } else {
      for (const l of nearer) {
        const bad = overrideProblems(base, l.item);
        issues.push(...bad);
        if (bad.length === 0) effective = { ...(effective as Criterion), enabled: l.item.enabled, ...(l.item.params === undefined ? {} : { params: l.item.params }) };
      }
    }
    const criterion = { ...(effective as Criterion), version };
    issues.push(...deps.validate(criterion));
    out.push({
      criterion: issues.length > 0 ? { ...criterion, enabled: false } : criterion,
      from: stored[0]?.from ?? 'default',
      overriddenAt: stored.map((l) => l.from).filter((s) => s.level !== 'global'),
      issues,
    });
  }
  return out;
}

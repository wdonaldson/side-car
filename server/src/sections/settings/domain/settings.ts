// The settings resolver and its write side. See ADR-0006 (scope cascade), ADR-0015 (caps combine by minimum) and
// AC-F00-5.2: code reads a setting through `settings.resolver.get(key, scope, who)`, never from a raw store or the
// environment (the `prdash/no-raw-setting` ESLint rule).
//
// Scopes form a tree, Global -> source -> org or project -> repo. A value resolves by walking from the scope up to Global
// and taking the first one set ('nearest'); a cap takes the smallest along the way ('min'); a collection merges item by
// item with the nearest scope winning each item ('merge-by-id'). The result says where the value came from.

import type { Clock, Ids, Principal, ResolvedValue, ScopeLevel, ScopeRef, SettingDefinition, SettingsRegistry, SettingsResolver } from '@prdash/contracts';
import { Value } from '@sinclair/typebox/value';
import type { TSchema } from '@sinclair/typebox';
import type { OverrideRow, SettingsStore } from './store.js';

export const GLOBAL: ScopeRef = { level: 'global', key: 'global' };
const LEVELS: readonly ScopeLevel[] = ['global', 'source', 'org', 'repo'];

/** The chain from a scope up to Global, nearest first, ending with Global itself. The sync section's `scope_node` implements it. */
export interface ScopeTree {
  path(scope: ScopeRef): Promise<ScopeRef[]>;
}

export type SettingsErrorCode = 'unknown-key' | 'invalid-value' | 'scope-not-allowed';

export class SettingsError extends Error {
  constructor(readonly code: SettingsErrorCode, message: string) {
    super(message);
    this.name = 'SettingsError';
  }
}

export interface SettingChange {
  key: string;
  scope: ScopeRef;
  from: unknown;
  to: unknown;
  who: Principal;
}

export interface SettingsDeps {
  registry: SettingsRegistry;
  store: SettingsStore;
  tree: ScopeTree;
  clock: Clock;
  ids: Ids;
  /** Called after each successful set or reset; the composition root writes the Activity entry (kind `settings`). */
  onChange?: (change: SettingChange) => void;
}

export interface OverrideView {
  scope: ScopeRef;
  key: string;
  itemId: string;
  value: unknown;
  updatedAt: number;
  updatedBy: string;
}

export interface Settings {
  readonly resolver: SettingsResolver;
  /** Sets `key` at `scope`. For a merge-by-id collection pass the item and its id. */
  set(key: string, scope: ScopeRef, value: unknown, who: Principal, itemId?: string): Promise<void>;
  /** Removes an override, so the layer above shows through. False when there was none. */
  reset(key: string, scope: ScopeRef, who: Principal, itemId?: string): Promise<boolean>;
  /** Every override the owner has, for the scope tree in Settings. */
  overrides(who: Principal): Promise<OverrideView[]>;
}

const depth = (level: ScopeLevel): number => LEVELS.indexOf(level);

export function createSettings(deps: SettingsDeps): Settings {
  const { registry, store, tree } = deps;

  const definition = (key: string): SettingDefinition => {
    const def = registry.get(key);
    if (def === undefined) throw new SettingsError('unknown-key', `No setting "${key}" is registered.`);
    return def;
  };

  const pathOf = async (def: SettingDefinition, scope: ScopeRef): Promise<ScopeRef[]> => (def.globalOnly ? [GLOBAL] : tree.path(scope));

  const layerOf = (row: OverrideRow, path: readonly ScopeRef[]): ScopeRef => path.find((s) => s.key === row.scopeKey) ?? GLOBAL;
  const resolved = <T>(value: unknown, from: ScopeRef | 'default'): ResolvedValue<T> => ({ value: value as T, from, layer: from === 'default' ? 'default' : from.level });

  const get = async <T>(key: string, scope: ScopeRef, who: Principal): Promise<ResolvedValue<T>> => {
    const def = definition(key);
    const path = await pathOf(def, scope);
    const rows = await store.list(who.id, key, path.map((s) => s.key));

    if (def.combine === 'merge-by-id') {
      const items = new Map<string, unknown>();
      for (const item of def.default as { id: string }[]) items.set(item.id, item);
      let nearest: ScopeRef | 'default' = 'default';
      for (const s of [...path].reverse()) {
        for (const row of rows.filter((r) => r.scopeKey === s.key && r.itemId !== '')) {
          items.set(row.itemId, row.value);
          nearest = s;
        }
      }
      return resolved<T>([...items.values()], nearest);
    }

    const plain = rows.filter((r) => r.itemId === '');
    if (def.combine === 'min') {
      // The values actually set along the path, smallest wins; the default applies only when nothing is set (#196).
      let best: { value: number; from: ScopeRef | 'default' } | undefined;
      for (const s of [...path].reverse()) {
        const row = plain.find((r) => r.scopeKey === s.key);
        if (row !== undefined && (best === undefined || (row.value as number) < best.value)) best = { value: row.value as number, from: s };
      }
      best ??= { value: def.default as number, from: 'default' };
      return resolved<T>(best.value, best.from);
    }

    for (const s of path) {
      const row = plain.find((r) => r.scopeKey === s.key);
      if (row !== undefined) return resolved<T>(row.value, s);
    }
    return resolved<T>(def.default, 'default');
  };

  const explain = async (key: string, scope: ScopeRef, who: Principal): Promise<ResolvedValue<unknown>[]> => {
    const def = definition(key);
    const path = await pathOf(def, scope);
    const rows = await store.list(who.id, key, path.map((s) => s.key));
    const layers = path.flatMap((s) => rows.filter((r) => r.scopeKey === s.key).map((r) => resolved<unknown>(r.value, layerOf(r, path))));
    return [...layers, resolved<unknown>(def.default, 'default')];
  };

  const check = (def: SettingDefinition, value: unknown, itemId: string | undefined): void => {
    let schema: TSchema = def.schema;
    if (def.combine === 'merge-by-id') {
      const items = (def.schema as { items?: TSchema }).items;
      if (itemId === undefined || itemId === '' || items === undefined) throw new SettingsError('invalid-value', `Setting "${def.key}" is a collection: set one item and pass its id.`);
      schema = items;
    } else if (itemId !== undefined && itemId !== '') {
      throw new SettingsError('invalid-value', `Setting "${def.key}" is not a collection; it has no items.`);
    }
    if (!Value.Check(schema, value)) {
      const first = [...Value.Errors(schema, value)][0];
      throw new SettingsError('invalid-value', `Setting "${def.key}": ${first?.path === '' || first === undefined ? '' : `${first.path} `}${first?.message ?? 'the value does not match its schema'}.`);
    }
  };

  const set: Settings['set'] = async (key, scope, value, who, itemId) => {
    const def = definition(key);
    if (def.globalOnly ? scope.level !== 'global' : depth(scope.level) > depth(def.minScope)) {
      throw new SettingsError('scope-not-allowed', `Setting "${key}" can be set at ${def.globalOnly ? 'Global only' : `Global down to ${def.minScope}`}, not at ${scope.level}.`);
    }
    check(def, value, itemId);
    const old = await store.put({ id: deps.ids.ulid(), ownerId: who.id, scopeKey: scope.key, layer: scope.level, key, itemId: itemId ?? '', value: structuredClone(value), updatedAt: deps.clock.now(), updatedBy: who.id });
    deps.onChange?.({ key, scope, from: old?.value, to: value, who });
  };

  const reset: Settings['reset'] = async (key, scope, who, itemId) => {
    definition(key);
    const gone = await store.remove(who.id, scope.key, key, itemId ?? '');
    if (gone === undefined) return false;
    deps.onChange?.({ key, scope, from: gone.value, to: undefined, who });
    return true;
  };

  return {
    resolver: { get, explain },
    set,
    reset,
    async overrides(who) {
      const rows = await store.listAll(who.id);
      return rows.map((r) => ({ scope: { level: r.layer, key: r.scopeKey }, key: r.key, itemId: r.itemId, value: r.value, updatedAt: r.updatedAt, updatedBy: r.updatedBy }));
    },
  };
}

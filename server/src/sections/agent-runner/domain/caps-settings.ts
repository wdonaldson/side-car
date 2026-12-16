// The cost caps as settings keys (ADR-0015, owner decisions 10 and 22). Each cap is a `min`-combined key, so a lower scope
// can tighten it and never raise it; Global holds the default. This file registers the keys and reads them back as the
// `PathCaps` the ledger wants. The hard ceiling that only the config file can set, and "no cap" (which needs typed
// confirmation in the UI), are not settings and are not here.

import type { Principal, ScopeLevel, ScopeRef, SettingsRegistry, SettingsResolver } from '@prdash/contracts';
import { Type } from '@sinclair/typebox';
import { CAP_KEYS, type CapKey, type CapSet, type PathCaps, type ScopePath } from './cost.js';

const USD = 1_000_000;

/** The owner's placeholder defaults (decision 22), until the F09 measurement spike sets real ones. */
export const CAP_DEFAULTS: Readonly<Record<CapKey, number>> = {
  dailyMicros: 5 * USD, perRunMicros: 1 * USD, runsPerDay: 20, runsPerHour: 6, runsPerPrPerDay: 3, concurrency: 1, maxTurns: 25, wallMs: 600_000,
};

export const CAP_SETTING_KEYS: Readonly<Record<CapKey, string>> = {
  dailyMicros: 'agent-runner.dailySpendMicros',
  perRunMicros: 'agent-runner.perRunMicros',
  runsPerDay: 'agent-runner.runsPerDay',
  runsPerHour: 'agent-runner.runsPerHour',
  runsPerPrPerDay: 'agent-runner.runsPerPrPerDay',
  concurrency: 'agent-runner.concurrency',
  maxTurns: 'agent-runner.maxTurns',
  wallMs: 'agent-runner.wallMs',
};

/** How many runs in a row may fail before auto-review stops (the breaker, ADR-0015). */
export const BREAKER_FAILURES_KEY = 'agent-runner.breakerFailures';
export const DEFAULT_BREAKER_FAILURES = 3;

export function registerAgentRunnerSettings(registry: SettingsRegistry): void {
  for (const key of CAP_KEYS) {
    registry.define({ key: CAP_SETTING_KEYS[key], schema: Type.Integer({ minimum: 0 }), default: CAP_DEFAULTS[key], combine: 'min', minScope: 'repo', globalOnly: false, tab: 'Agent runner', since: '0.1.0' });
  }
  registry.define({ key: BREAKER_FAILURES_KEY, schema: Type.Integer({ minimum: 1, maximum: 20 }), default: DEFAULT_BREAKER_FAILURES, combine: 'nearest', minScope: 'global', globalOnly: true, tab: 'Agent runner', since: '0.1.0' });
}

const SLOT: Record<ScopeLevel, keyof PathCaps> = { global: 'global', source: 'source', org: 'project', repo: 'repo' };

/** The natural key of the repo a run belongs to: its source, then the repo path (`gh:github.com/acme/api`). */
export const repoScopeKey = (scope: ScopePath): string => `${scope.source}/${scope.repo}`;

/**
 * The caps in force on a run's scope path, each at the scope that set it. The ledger measures spend and counts per scope
 * and combines the caps by minimum, so it needs each scope's own value, which `explain` gives and `get` (the single
 * effective value) does not. A Global override replaces the default; the default stands in when Global is not set.
 */
export async function resolvePathCaps(resolver: SettingsResolver, who: Principal, scope: ScopePath): Promise<PathCaps> {
  const at: ScopeRef = { level: 'repo', key: repoScopeKey(scope) };
  const out: Required<Pick<PathCaps, 'global'>> & PathCaps = { global: {} };
  for (const key of CAP_KEYS) {
    const layers = await resolver.explain(CAP_SETTING_KEYS[key], at, who);
    const fromGlobal = layers.some((l) => l.from !== 'default' && l.from.level === 'global');
    for (const layer of layers) {
      if (layer.from === 'default' && fromGlobal) continue;
      const slot = layer.from === 'default' ? 'global' : SLOT[layer.from.level];
      const caps: CapSet = (out[slot] ??= {});
      const value = layer.value as number;
      caps[key] = caps[key] === undefined || caps[key] === null ? value : Math.min(caps[key], value);
    }
  }
  return out;
}

/**
 * The caps for the runs that are next in line, read ahead (async, before the lease) so the ledger's admission, which is
 * synchronous and runs inside the lease transaction, can read them. Rebuilt on every `prepare`.
 */
export interface CapsCache {
  prepare(scopes: readonly ScopePath[]): Promise<void>;
  ready(scope: ScopePath): boolean;
  /** Throws when the scope was not prepared: admission checks `ready` first. */
  capsFor(scope: ScopePath): PathCaps;
}

export function createCapsCache(resolve: (scope: ScopePath) => Promise<PathCaps>): CapsCache {
  let cache = new Map<string, PathCaps>();
  return {
    async prepare(scopes) {
      const next = new Map<string, PathCaps>();
      for (const s of scopes) {
        const key = repoScopeKey(s);
        if (!next.has(key)) next.set(key, await resolve(s));
      }
      cache = next;
    },
    ready: (scope) => cache.has(repoScopeKey(scope)),
    capsFor(scope) {
      const caps = cache.get(repoScopeKey(scope));
      if (caps === undefined) throw new Error(`The caps for ${repoScopeKey(scope)} were not read yet.`);
      return caps;
    },
  };
}

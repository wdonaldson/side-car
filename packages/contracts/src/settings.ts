// Settings key registry and the resolver. Section: settings. See ADR-0006, ADR-0015 (ceilings), ADR-0019 (layers).

import type { TSchema, Static } from '@sinclair/typebox';
import type { Principal } from './storage.js';

export const SETTINGS_CONTRACT_VERSION = '1.0.0';

export type ScopeLevel = 'global' | 'source' | 'org' | 'repo';
export interface ScopeRef { level: ScopeLevel; key: string } // natural key, e.g. 'gh:github.com/<nodeId>'

/** How values combine along the scope path. 'min' is for caps: a lower scope can lower, never raise. */
export type Combine = 'nearest' | 'min' | 'merge-by-id';

export interface SettingDefinition<S extends TSchema = TSchema> {
  key: string;                    // '<section>.<name>', e.g. 'agent-runner.dailySpendMicros'
  schema: S;
  default: Static<S>;
  minScope: ScopeLevel;           // the lowest scope that may override it
  globalOnly: boolean;
  combine: Combine;               // 'merge-by-id' for collections such as 'criteria'
  secretRef?: boolean;            // value is a credential reference, never a secret
  tab: string;                    // Settings tab that hosts it
  since: string;                  // app version that added it
}

export interface ResolvedValue<T> { value: T; from: ScopeRef | 'default'; layer: string }

/** The only way to read a setting (AC-F00-5.2). Layers today: global, source, org, repo. */
export interface SettingsResolver {
  get<T>(key: string, scope: ScopeRef, who: Principal): Promise<ResolvedValue<T>>;
  explain(key: string, scope: ScopeRef, who: Principal): Promise<ResolvedValue<unknown>[]>; // every layer's value
}

export interface SettingsRegistry {
  define(def: SettingDefinition): void;   // duplicate key or invalid default throws at startup
  get(key: string): SettingDefinition | undefined;
  list(): readonly SettingDefinition[];
}

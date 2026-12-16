// Shared base for every extension point. Lives in @prdash/contracts.
// Design contract for F00 (#101); see ADR-0013. Not compiled until the M0 scaffold.

export const EXTENSION_CONTRACT_VERSION = '1.0.0';

export type ContractName =
  | 'source-connector' | 'review-engine' | 'ranking-signal' | 'focus-reason'
  | 'notification-channel' | 'settings-key' | 'fact-provider' | 'criteria-operator'
  | 'system-alert-source';

export interface Extension {
  readonly id: string;                 // unique within its contract, e.g. 'github', 'claude-cli'
  readonly contract: ContractName;
  readonly contractVersion: string;    // semver of the contract it was written against
  readonly settings?: readonly import('./settings.js').SettingDefinition[]; // keys it contributes
}

/** Every decision the user can ask "why?" about returns one of these. */
export interface Explanation {
  text: string;                         // rendered for the UI, no PR text
  data?: Record<string, unknown>;
  resolvedFrom?: import('./settings.js').ScopeRef; // where a setting value came from
}

/**
 * Registry per contract, filled only from server/src/registrations.ts.
 * register() rejects: wrong contract name, duplicate id, major != host major,
 * minor > host minor. It also registers the extension's settings keys.
 */
export interface Registry<T extends Extension> {
  readonly contract: ContractName;
  readonly hostVersion: string;
  register(ext: T): void;
  get(id: string): T | undefined;
  list(): readonly T[];
}

// Criteria engine (F17). Section: criteria. See ADR-0014.
// Code extension points: FactProvider, CriteriaOperator, SystemAlertSource.
// Data contract: Criterion (JSON, validated by schemaVersion).

import type { Extension, Explanation } from './extension.js';
import type { ScopeRef } from './settings.js';
import type { PrKey, Principal } from './storage.js';

export const CRITERIA_SCHEMA_VERSION = '1.2.0';   // the criteria language
export const FACT_CATALOG_VERSION = '1.0.0';      // facts are deprecated, never silently removed

export type Tri = true | false | 'unknown';
export type FactType = 'bool' | 'int' | 'duration' | 'ratio' | 'enum' | 'string' | 'string[]' | 'ref' | 'ref[]' | 'file-list';
export type FactOrigin = 'platform' | 'derived' | 'criteria' | 'ai';   // 'ai' is quarantined

export interface FactDefinition {
  id: string;                    // 'size.linesChanged', 'author.type', 'ai.highestSeverity'
  type: FactType; enumValues?: readonly string[]; unit?: string;
  label: string; description: string; example: unknown;
  origin: FactOrigin;
  stratum: 0 | 1 | 2 | 3 | 4;    // a criterion that defines a fact may use only lower strata
  section: string;               // owning section
  viewerRelative: boolean;       // results keyed by principal
  platforms: readonly ('github' | 'ado')[]; // a fact a platform lacks is 'unknown' there
  /** The catalogue version that deprecated the fact. Facts are deprecated, never silently removed; criteria that use one keep working. */
  deprecated?: string;
  /** The fact is about one changed file and is read inside anyFile, allFiles or noFile. */
  perFile?: boolean;
}

export interface FactSnapshot {
  prKey: PrKey; principal: Principal; scope: ScopeRef; now: number;
  get(fact: string): unknown | 'unknown';
}

/** What the providers of the strata below a provider's own filled: read-only, and `'unknown'` for a fact nobody filled (F04). */
export interface LowerFacts {
  get(fact: string): unknown | 'unknown';
}

export interface FactProvider extends Extension {
  readonly contract: 'fact-provider';
  readonly facts: readonly FactDefinition[];
  /**
   * The stratum the provider runs in (F04): providers run stratum by stratum, lowest first, and those of one stratum together. Absent
   * is 0, so a provider written before strata run as before.
   */
  readonly stratum?: 0 | 1 | 2 | 3 | 4;
  /** Pure over already-loaded data; providers in higher sections are wired in registrations.ts. */
  provide(pr: PrKey, principal: Principal, into: Map<string, unknown>): Promise<void>;
  /**
   * The same as `provide`, given what the strata below this provider's own filled (F04). When a provider has it, the engine calls it
   * in place of `provide`, which such a provider leaves as a no-op. A provider that reads nothing below it implements only `provide`.
   */
  provideAbove?(pr: PrKey, principal: Principal, into: Map<string, unknown>, lower: LowerFacts): Promise<void>;
}

export interface CriteriaOperator extends Extension {
  readonly contract: 'criteria-operator';
  readonly op: string;                         // 'eq', 'in', 'lte', 'glob', 'allFiles', ...
  readonly appliesTo: readonly FactType[];
  compile(value: unknown): (factValue: unknown) => Tri;
  template: string;                            // explanation text, e.g. '{label} is at most {value}'
}

export type CriterionKind =
  | 'view' | 'group' | 'urgency' | 'auto-review' | 'risk-tier'
  | 'fast-path' | 'bulk-prefilter' | 'agent-detector' | 'ranking-flag';

export type Condition =
  | { all: Condition[] } | { any: Condition[] } | { not: Condition }
  | { fact: string; op: string; value: unknown }
  | { anyFile: Condition } | { allFiles: Condition } | { noFile: Condition };

/** Data. Limits: depth <= 8, <= 64 nodes, <= 200 criteria per scope. No `then` schema can post. */
export interface Criterion {
  schemaVersion: string;
  id: string; kind: CriterionKind; version: number;   // version bumps on every save
  label: string; description?: string; group?: string; enabled: boolean;
  on?: readonly string[];                              // auto-review: event kinds
  params?: Record<string, { type: string; default: unknown; min?: number; max?: number; enum?: unknown[] }>;
  when: Condition;
  then?: Record<string, unknown>;                      // per-kind schema
}

export interface Trace {
  node: string; result: Tri; facts: Record<string, unknown>; text: string;
  children?: Trace[];
  floor?: string;                                      // set when a code floor decided this node
}

export interface CompiledCriterion {
  id: string; version: number; scope: ScopeRef; factsUsed: ReadonlySet<string>;
  eval(s: FactSnapshot): Tri;
  explain(s: FactSnapshot): Trace;                    // on demand only
}

export interface ValidationIssue { criterionId: string; path: string; message: string; floor?: string }

export interface CriteriaEngine {
  validate(c: Criterion): ValidationIssue[];          // unknown fact or op, ai.* in a guarded kind, strata cycle, limits
  compile(c: Criterion, scope: ScopeRef): CompiledCriterion; // cached by (id, version, scope)
  /** user(pr) AND floor(pr) for guarded kinds; floors are code and appear as trace nodes. */
  evaluate(kind: CriterionKind, s: FactSnapshot): Promise<{ id: string; version: number; result: Tri }[]>;
  explain(criterionId: string, s: FactSnapshot): Promise<Trace & Explanation>;
  importPack(pack: { packVersion: string; schemaVersion: string; facts: string; criteria: Criterion[] }):
    Promise<{ added: string[]; rejected: ValidationIssue[] }>;
}

/** Urgency items that are not about a PR: credential expiry, worker down, canary failed. */
export interface SystemAlertSource extends Extension {
  readonly contract: 'system-alert-source';
  alerts(now: number): Promise<readonly { id: string; urgency: 'now' | 'today' | 'soon'; why: Explanation }[]>;
}

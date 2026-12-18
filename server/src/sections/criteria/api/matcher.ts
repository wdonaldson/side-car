// What the preview and explain routes need of the section that holds the PRs (F17 T024). `criteria` does not know the queue: the
// composition root hands the routes a matcher built in `ranking`, which judges a compiled criterion over the queue's current PRs
// with the same facts the queue's views read. A fact the queue cannot give is `unknown` in every trace, never false.

import type { CompiledCriterion, Principal, ScopeRef, Tri, Trace } from '@prdash/contracts';

export interface MatchedPr {
  prKey: string;
  repo: string;
  number: number;
  title: string;
  /** What the draft says of this PR. */
  now: Tri;
  /** What the criterion in force says; `none` when there is none (a new criterion). */
  before: Tri | 'none';
  trace: Trace;
}

export interface MatchReport {
  considered: number;
  /** PRs the criterion in force matches, and the draft matches. */
  was: number;
  matching: number;
  /** PRs the draft could not judge. */
  unknown: number;
  /** In full, before the lists are cut. */
  joined: number;
  left: number;
  joins: MatchedPr[];
  leaves: MatchedPr[];
}

export interface CriteriaMatcher {
  /** The facts the queue supplies itself, which the engine's providers do not fill: what the routes tell `compile` and `unavailable`, so "not available yet" is said only of a fact nothing supplies. */
  readonly supplied?: ReadonlySet<string>;
  /** The draft, and the criterion it would replace, over the PRs of `who` that `scope` covers (every PR at Global; the PRs of a repository, or of an org or source, below it). Derived facts follow the criteria in force at `scope`. Writes nothing. */
  preview(who: Principal, draft: CompiledCriterion, current: CompiledCriterion | undefined, limit: number, scope?: ScopeRef): Promise<MatchReport>;
  /** One PR under one criterion, its derived facts read from the criteria in force at `scope`; undefined when the PR is not one of `who`'s. */
  explain(who: Principal, criterion: CompiledCriterion, prKey: string, scope?: ScopeRef): Promise<{ result: Tri; trace: Trace } | undefined>;
}

// Strata (ADR-0014, F17 T003). Some criteria *define* a fact: a risk-tier criterion defines `risk.tier`, a fast-path criterion
// `fastPath.eligible`, an agent detector `author.type`. A criterion that defines a fact may read only facts of a lower stratum,
// so evaluation can run stratum by stratum and there is no cycle. This checks that on save and gives the evaluation order.

import type { Criterion, CriterionKind, FactDefinition, ValidationIssue } from '@prdash/contracts';
import { factsUsed } from './schema.js';

/** The facts a kind of criterion defines. Kinds not listed define none: they only read. */
export const DEFINES: Partial<Record<CriterionKind, readonly string[]>> = {
  'risk-tier': ['risk.tier', 'risk.ruleMatched'],
  'fast-path': ['fastPath.eligible'],
  'agent-detector': ['author.type', 'author.agentName'],
};

export const defines = (c: Pick<Criterion, 'kind'>): readonly string[] => DEFINES[c.kind] ?? [];

/** The stratum a criterion's own answer lives at: the highest stratum of the facts it defines, or none for a pure reader. */
export function stratumOf(c: Pick<Criterion, 'kind'>, catalogue: ReadonlyMap<string, FactDefinition>): number | undefined {
  const levels: number[] = [];
  for (const id of defines(c)) {
    const s = catalogue.get(id)?.stratum;
    if (s !== undefined) levels.push(s);
  }
  return levels.length === 0 ? undefined : Math.max(...levels);
}

/** Every reason these criteria break the strata rule or form a cycle; empty when they are fine. */
export function strataIssues(criteria: readonly Criterion[], catalogue: ReadonlyMap<string, FactDefinition>): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const definers = new Map<string, Criterion[]>();
  for (const c of criteria) for (const f of defines(c)) definers.set(f, [...(definers.get(f) ?? []), c]);

  for (const c of criteria) {
    const own = stratumOf(c, catalogue);
    if (own === undefined) continue;
    for (const read of factsUsed(c)) {
      const s = catalogue.get(read)?.stratum;
      if (s !== undefined && s >= own) out.push({ criterionId: c.id, path: 'when', message: `reads ${read} (stratum ${s}), which is not below the facts it defines (stratum ${own}); a criterion that defines a fact may use only lower strata` });
    }
  }

  // A cycle: criterion A reads a fact that B defines and B reads a fact that A defines.
  const edges = (c: Criterion): Criterion[] => factsUsed(c).flatMap((f) => definers.get(f) ?? []).filter((d) => d.id !== c.id);
  const state = new Map<string, 'open' | 'done'>();
  const stack: string[] = [];
  const visit = (c: Criterion): void => {
    if (state.get(c.id) === 'done') return;
    if (state.get(c.id) === 'open') {
      const at = stack.indexOf(c.id);
      out.push({ criterionId: c.id, path: 'when', message: `forms a cycle: ${[...stack.slice(at), c.id].join(' reads facts defined by ')}` });
      return;
    }
    state.set(c.id, 'open');
    stack.push(c.id);
    for (const d of edges(c)) visit(d);
    stack.pop();
    state.set(c.id, 'done');
  };
  criteria.forEach(visit);
  return out;
}

/** The criteria in the order to evaluate them: those that define facts, lowest stratum first, then the pure readers. */
export function evaluationOrder<T extends Criterion>(criteria: readonly T[], catalogue: ReadonlyMap<string, FactDefinition>): T[] {
  const rank = (c: T): number => stratumOf(c, catalogue) ?? Number.POSITIVE_INFINITY;
  return [...criteria].sort((a, b) => rank(a) - rank(b));
}

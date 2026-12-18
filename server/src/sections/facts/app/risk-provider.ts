import type { Criterion, FactDefinition, FactProvider, FactSnapshot, LowerFacts, PrKey, Principal, ScopeRef } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { factDefinition } from '../../criteria/index.js';
import type { PrCache } from '../../sync/index.js';
import { firstPath, resolveRisk, withoutContent, type RiskRuleResult } from '../domain/risk.js';
import { createJudge } from './judge.js';

// The risk tier of a PR as facts (F04 T012, AC-F04-3.1, decision D1). A stratum-2 provider: it judges the enabled `risk-tier`
// criteria in force at the PR's repo scope over the facts below it (the PR's own, the files, the content check), and resolves them with
// the pure rule of `domain/risk.ts`, the one rule the queue and the PR view share. It decides nothing itself: a rule is a criterion a
// person can read and edit (ADR-0014), and no AI input is read. Nothing here writes or reads a platform.

export const RISK_PROVIDER_ID = 'facts.risk';

export interface RiskDeps {
  prs: Pick<PrCache, 'get'>;
  /** The criteria in force at a scope for a person; only enabled `risk-tier` ones are used. */
  criteria: (scope: ScopeRef, who: Principal) => Promise<readonly Criterion[]>;
  now?: () => number;
}

const FACTS = ['risk.tier', 'risk.ruleMatched', 'risk.matchedPath'] as const;

const defs = (ids: readonly string[]): FactDefinition[] =>
  ids.map((id) => {
    const d = factDefinition(id);
    if (d === undefined) throw new Error(`the fact catalogue does not define "${id}"`);
    return d;
  });

export function createRiskFactProvider(deps: RiskDeps): FactProvider {
  const judge = createJudge();
  const now = deps.now ?? Date.now;
  return {
    id: RISK_PROVIDER_ID,
    contract: 'fact-provider',
    contractVersion: EXTENSION_CONTRACT_VERSION,
    stratum: 2,
    facts: defs(FACTS),
    async provide() {
      // Reads the strata below it, so the engine calls `provideAbove`.
    },
    async provideAbove(pr: PrKey, principal: Principal, into: Map<string, unknown>, lower: LowerFacts) {
      const cached = await deps.prs.get(pr);
      if (cached === undefined) return;
      const scope: ScopeRef = { level: 'repo', key: cached.scopeKey };
      const snapshot: FactSnapshot = { prKey: pr, principal, scope, now: now(), get: (id) => lower.get(id) };
      const rules: { c: Criterion; result: RiskRuleResult }[] = [];
      for (const c of await deps.criteria(scope, principal)) {
        const tier = c.then?.['tier'];
        if (c.kind !== 'risk-tier' || !c.enabled || typeof tier !== 'string') continue;
        // A rule that cannot be compiled or judged is `unknown`, never "no": a tier a rule could have raised is not reported without it.
        rules.push({ c, result: { id: c.id, tier, result: judge.eval(c, scope, snapshot) } });
      }
      const risk = resolveRisk(rules.map((r) => r.result));
      if (risk.tier === 'unknown' || risk.ruleMatched === undefined) return;
      into.set('risk.tier', risk.tier);
      into.set('risk.ruleMatched', risk.ruleMatched);
      // The explanation is asked of the one matched rule only: it is on demand and dearer than judging.
      const matched = rules.find((r) => r.c.id === risk.ruleMatched);
      const trace = matched === undefined ? undefined : judge.explain(matched.c, scope, snapshot);
      let path = trace === undefined ? undefined : firstPath(trace);
      // The rule matched on content, which names no path: the path comes from the path condition beside it that also held, or from the first other rule at
      // the same tier that matched on a path. None of them matched on a path: no path is shown.
      // (The variant has its own id: the engine compiles by id and version.)
      if (path === undefined && matched !== undefined) {
        const pathOnly = withoutContent(matched.c.when);
        const others = rules.filter((r) => r !== matched && r.result.result === true && r.result.tier === risk.tier).map((r) => r.c);
        const asked: Criterion[] = [...(pathOnly === undefined ? [] : [{ ...matched.c, id: `${matched.c.id}-path-only`, when: pathOnly } as Criterion]), ...others];
        for (const c of asked) {
          const t = judge.explain(c, scope, snapshot);
          const found = t === undefined || t.result !== true ? undefined : firstPath(t);
          if (found !== undefined) {
            path = found;
            break;
          }
        }
      }
      if (path !== undefined) into.set('risk.matchedPath', path);
    },
  };
}

import type { CompiledCriterion, Criterion, FactSnapshot, ScopeRef, Trace, Tri } from '@prdash/contracts';
import { createCriteriaEngine } from '../../criteria/index.js';

// How a provider in `facts` judges the criteria of one kind (F04 T008, T012): a compile-only criteria engine of its own, so the provider
// needs no handle on the engine that registers it, and compiling kept by what the criterion is, since judging is cheaper than compiling.

export interface Judge {
  /** What the criterion says over the snapshot; `unknown` when it cannot be compiled or judged, never "no". */
  eval(c: Criterion, scope: ScopeRef, snapshot: FactSnapshot): Tri;
  /** Why it said so, for one criterion; undefined when it cannot be compiled or explained. */
  explain(c: Criterion, scope: ScopeRef, snapshot: FactSnapshot): Trace | undefined;
}

export function createJudge(): Judge {
  const compiler = createCriteriaEngine();
  const compiled = new Map<string, CompiledCriterion | null>();
  const compile = (c: Criterion, scope: ScopeRef): CompiledCriterion | undefined => {
    const key = `${scope.key}|${c.id}@${String(c.version)}:${JSON.stringify(c.params ?? null)}:${JSON.stringify(c.when)}`;
    if (!compiled.has(key)) {
      try {
        compiled.set(key, compiler.compile(c, scope));
      } catch {
        compiled.set(key, null);
      }
    }
    return compiled.get(key) ?? undefined;
  };
  return {
    eval(c, scope, snapshot) {
      try {
        return compile(c, scope)?.eval(snapshot) ?? 'unknown';
      } catch {
        return 'unknown';
      }
    },
    explain(c, scope, snapshot) {
      try {
        return compile(c, scope)?.explain(snapshot);
      } catch {
        return undefined;
      }
    },
  };
}

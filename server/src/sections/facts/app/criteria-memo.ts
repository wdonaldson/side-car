import type { Criterion, Principal, ScopeRef } from '@prdash/contracts';

// The criteria in force at a scope, kept briefly (F04 T024). `facts.provenance` and `facts.risk` each read them for every PR they
// judge, and a read goes through the settings cascade and a validation of every criterion; Focus builds a snapshot per PR and a queue
// read builds hundreds. So the answer for one scope and person is kept, and let go the moment a criterion changes (the criteria
// service says so) or after a short time as a backstop, so a rule edit shows on the next snapshot, not a minute later. A failed read is
// not kept: the next one asks again.

export interface CriteriaMemo {
  list(scope: ScopeRef, who: Principal): Promise<readonly Criterion[]>;
  /** Lets go of everything kept: a criterion changed. */
  clear(): void;
}

export interface CriteriaMemoDeps {
  source(scope: ScopeRef, who: Principal): Promise<readonly Criterion[]>;
  /** How long an answer is kept when nothing says a criterion changed. */
  ttlMs?: number;
  now?: () => number;
}

export const CRITERIA_MEMO_TTL_MS = 5_000;

export function createCriteriaMemo(deps: CriteriaMemoDeps): CriteriaMemo {
  const ttl = deps.ttlMs ?? CRITERIA_MEMO_TTL_MS;
  const now = deps.now ?? Date.now;
  let kept = new Map<string, { at: number; answer: Promise<readonly Criterion[]> }>();
  return {
    list(scope, who) {
      const key = `${who.id}\u0000${scope.level}\u0000${scope.key}`;
      const had = kept.get(key);
      if (had !== undefined && now() - had.at < ttl) return had.answer;
      const answer = deps.source(scope, who);
      const entry = { at: now(), answer };
      kept.set(key, entry);
      // A read that failed is not kept for the next one (unless a clear has already replaced the map).
      answer.catch(() => {
        if (kept.get(key) === entry) kept.delete(key);
      });
      return answer;
    },
    clear() {
      kept = new Map();
    },
  };
}

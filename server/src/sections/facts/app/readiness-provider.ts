import type { FactDefinition, FactProvider, PrKey } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { factDefinition } from '../../criteria/index.js';
import type { PrCache } from '../../sync/index.js';
import { readinessFacts } from '../domain/readiness-facts.js';
import { readinessOf } from '../domain/readiness.js';

// The readiness facts (F05 T007, AC-F05-1.1, FR-009): what the platform's merge rules say of a cached PR, over `readinessOf`. A PR the
// cache does not hold fills nothing, so its facts read `unknown`, never "not ready". `readiness.autoMergeOn` is not filled in M1.
// `checks.*`, `approvals.*` and `workItem.linked` are owned by sync in the catalogue; until sync has a provider of its own this one fills
// them from the same function, so the checklist, the queue and a criterion agree.

export const READINESS_PROVIDER_ID = 'facts.readiness';

/** The ids this provider declares. */
export const READINESS_FACT_IDS = [
  'readiness.ready', 'readiness.conflict', 'readiness.mergeable', 'checks.required', 'checks.failingNames',
  'approvals.count', 'approvals.required', 'approvals.remaining', 'approvals.changesRequested', 'workItem.linked',
] as const;

export interface ReadinessFactsDeps {
  prs: Pick<PrCache, 'get'>;
}

const defs = (...ids: readonly string[]): FactDefinition[] =>
  ids.map((id) => {
    const d = factDefinition(id);
    if (d === undefined) throw new Error(`the fact catalogue does not define "${id}"`);
    return d;
  });

export function createReadinessFactProvider(deps: ReadinessFactsDeps): FactProvider {
  return {
    id: READINESS_PROVIDER_ID,
    contract: 'fact-provider',
    contractVersion: EXTENSION_CONTRACT_VERSION,
    facts: defs(...READINESS_FACT_IDS),
    async provide(pr: PrKey, _principal, into) {
      const cached = await deps.prs.get(pr);
      if (cached === undefined) return;
      for (const [id, v] of readinessFacts(readinessOf(cached.detail), cached.detail)) into.set(id, v);
    },
  };
}

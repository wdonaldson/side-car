import type { AccountRef, Criterion, ScopeRef } from '@prdash/contracts';
import { createFactProviders } from '../../src/fact-providers.js';
import { createCriteriaEngine, loadBuiltinPack } from '../../src/sections/criteria/index.js';
import { createEngineFacts } from '../../src/sections/ranking/adapters/engine-facts.js';
import type { EngineFacts } from '../../src/sections/ranking/adapters/cache-queue.js';
import type { PrCache } from '../../src/sections/sync/index.js';

/**
 * The engine's facts for a queue test, composed the way the server composes them for the queue: the built-in providers over the PR
 * cache (or whatever `prs` is), the built-in criteria in force, and no blob reader. `changed()` moves the version, as a change to
 * the criteria does.
 */
export function queueEngineFacts(
  prs: Pick<PrCache, 'get'>,
  opts: { criteria?: (scope: ScopeRef) => readonly Criterion[]; personName?: EngineFacts['personName']; personOf?: (sourceId: string, account: AccountRef) => Promise<string | undefined>; now?: () => number } = {},
): EngineFacts & { changed(): void } {
  const builtin = loadBuiltinPack().criteria;
  const criteria = opts.criteria ?? ((_scope: ScopeRef): readonly Criterion[] => builtin);
  let version = 0;
  const facts = createEngineFacts({
    engine: (over) =>
      createCriteriaEngine({
        providers: createFactProviders({ prs: over, blobReader: () => undefined, belowReserve: () => false, criteria: (scope) => Promise.resolve(criteria(scope)), ...(opts.personOf === undefined ? {} : { personOf: opts.personOf }) }),
      }),
    prs,
    now: opts.now ?? Date.now,
    version: () => version,
    ruleName: (_who, scopeKey, id) => {
      const rule = criteria({ level: 'repo', key: scopeKey }).find((c) => c.id === id)?.then?.['rule'];
      return Promise.resolve(typeof rule === 'string' ? rule : undefined);
    },
    ...(opts.personName === undefined ? {} : { personName: opts.personName }),
  });
  return { ...facts, changed: () => void (version += 1) };
}

import type { CachedPullRequest, PrKey, Principal } from '@prdash/contracts';
import type { Engine } from '../../criteria/index.js';
import type { PrCache } from '../../sync/index.js';
import type { EngineFacts } from './cache-queue.js';

// The queue's way to the engine's facts (F04 T014). A queue read has already read each PR it works on, and five providers asking the
// cache for the same PR again cost more than the rest of a 500-row read put together, so the PR is handed to them for the length of
// one snapshot. Reads of a list are one after another; a PR handed over is taken back when its snapshot is built.

export interface EngineFactsDeps {
  /** Builds the engine over the PR cache it is given, which is this one's, wrapped so a PR in hand is not read again. */
  engine(prs: Pick<PrCache, 'get'>): Pick<Engine, 'buildSnapshot'>;
  prs: Pick<PrCache, 'get'>;
  now: () => number;
  /** A number that changes when the criteria in force do. */
  version: () => number;
  ruleName?: EngineFacts['ruleName'];
  personName?: EngineFacts['personName'];
}

export function createEngineFacts(deps: EngineFactsDeps): EngineFacts {
  const inHand = new Map<string, CachedPullRequest>();
  const engine = deps.engine({ get: (key: PrKey) => Promise.resolve(inHand.get(key)).then((held) => held ?? deps.prs.get(key)) });
  return {
    async read(cached: CachedPullRequest, who: Principal) {
      inHand.set(cached.detail.prKey, cached);
      try {
        return await engine.buildSnapshot(cached.detail.prKey, who, { level: 'repo', key: cached.scopeKey }, deps.now());
      } finally {
        inHand.delete(cached.detail.prKey);
      }
    },
    version: deps.version,
    ...(deps.ruleName === undefined ? {} : { ruleName: deps.ruleName }),
    ...(deps.personName === undefined ? {} : { personName: deps.personName }),
  };
}

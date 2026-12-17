import type { CachedPullRequest, PrKey, PrListItem, PrListQuery, ScopeRef } from '@prdash/contracts';
import type { PrCache } from './pr-cache.js';

/**
 * The cache as everything else may read it (F01 US4): a PR in a repo the user excluded is not there. The rows stay, so
 * including the repo again shows them at once, without asking the platform for what has not changed. The exclusion is the
 * resolved `sync.excluded` of the PR's repo, through the settings cascade, so an org's exclusion reaches its repos.
 */
export interface VisiblePrsDeps {
  cache: Pick<PrCache, 'list' | 'get'>;
  excluded(scope: ScopeRef): Promise<boolean>;
}

export interface VisiblePrs {
  list(query?: PrListQuery): Promise<PrListItem[]>;
  get(prKey: PrKey): Promise<CachedPullRequest | undefined>;
}

export function createVisiblePrs(deps: VisiblePrsDeps): VisiblePrs {
  /** One answer per repo, however many PRs it holds. */
  async function visibleScopes(keys: Iterable<string>): Promise<Set<string>> {
    const shown = new Set<string>();
    for (const key of new Set(keys)) if (!(await deps.excluded({ level: 'repo', key }))) shown.add(key);
    return shown;
  }
  return {
    async list(query) {
      const rows = await deps.cache.list(query);
      const shown = await visibleScopes(rows.map((r) => r.scopeKey));
      return rows.filter((r) => shown.has(r.scopeKey));
    },
    async get(prKey) {
      const pr = await deps.cache.get(prKey);
      if (pr === undefined) return undefined;
      return (await deps.excluded({ level: 'repo', key: pr.scopeKey })) ? undefined : pr;
    },
  };
}

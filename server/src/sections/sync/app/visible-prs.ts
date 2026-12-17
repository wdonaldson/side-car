import type { CachedPullRequest, ClosedPrStore, PrKey, PrListItem, PrListQuery, ScopeRef } from '@prdash/contracts';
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

export interface VisibleClosedPrsDeps {
  closed: ClosedPrStore;
  excluded(scope: ScopeRef): Promise<boolean>;
}

/** The repo scope a PR key names: `gh:github.com/org/repo#12` is in `gh:github.com/org/repo`, `ado:host/Project/repo!12` in `ado:host/Project/repo`. */
const repoScopeOf = (prKey: string): string => /^(.+)[#!]\d+$/.exec(prKey)?.[1] ?? prKey;

/**
 * The closed-PR store as History may read it (F01 US4, T036): the PRs of a repo the user excluded are not listed or opened, as in the
 * queue. The rows stay, so including the repo again brings them back; writing, removing and the retention prune are not filtered.
 */
export function createVisibleClosedPrs(deps: VisibleClosedPrsDeps): ClosedPrStore {
  const shown = async (prKey: string): Promise<boolean> => !(await deps.excluded({ level: 'repo', key: repoScopeOf(prKey) }));
  return {
    put: (row) => deps.closed.put(row),
    remove: (ownerId, prKey) => deps.closed.remove(ownerId, prKey),
    prune: (ownerId, before) => deps.closed.prune(ownerId, before),
    async get(ownerId, prKey) {
      return (await shown(prKey)) ? deps.closed.get(ownerId, prKey) : undefined;
    },
    async list(ownerId) {
      const rows = await deps.closed.list(ownerId);
      const keep = new Map<string, boolean>();
      for (const k of new Set(rows.map((r) => repoScopeOf(r.prKey)))) keep.set(k, !(await deps.excluded({ level: 'repo', key: k })));
      return rows.filter((r) => keep.get(repoScopeOf(r.prKey)) === true);
    },
  };
}

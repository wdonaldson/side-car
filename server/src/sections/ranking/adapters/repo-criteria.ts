// The criteria in force at each repository that has an override (F17 T022, AC-F17-1.2). A scope may change a criterion's `enabled` and
// `params` below Global; the PRs of that scope (a repository, or every repository of an org or source) are judged by the result and
// no other PR is. Only a repository with a stored override at or above it is read again: the rest keep the criteria in force at Global.

import type { Criterion, Principal, ScopeRef } from '@prdash/contracts';
import { repoKeyOf, type CriteriaByRepo } from './engine-views.js';

export interface RepoCriteriaDeps {
  /** Every scope below Global that stores a criterion (the criteria service's `overrides`). */
  overrides: (who: Principal) => Promise<readonly { scope: ScopeRef }[]>;
  /** The criteria in force at a scope (the criteria service's `list`). */
  list: (scope: ScopeRef, who: Principal) => Promise<readonly { criterion: Criterion }[]>;
}

/** Whether a stored scope covers a repository: it is the repository, or an org or source above it (keys are paths, `gh:github.com/acme/api` is under `gh:github.com/acme`). */
const covers = (stored: string, repo: string): boolean => stored === repo || repo.startsWith(`${stored}/`);

export async function criteriaByRepo(deps: RepoCriteriaDeps, who: Principal, prKeys: Iterable<string>): Promise<CriteriaByRepo> {
  const stored = [...new Set((await deps.overrides(who)).map((o) => o.scope.key))];
  const out = new Map<string, readonly Criterion[]>();
  if (stored.length === 0) return out;
  const repos = new Set<string>();
  for (const k of prKeys) {
    const repo = repoKeyOf(k);
    if (repo !== undefined) repos.add(repo);
  }
  for (const repo of repos) {
    if (!stored.some((s) => covers(s, repo))) continue;
    out.set(repo, (await deps.list({ level: 'repo', key: repo } as ScopeRef, who)).map((r) => r.criterion));
  }
  return out;
}

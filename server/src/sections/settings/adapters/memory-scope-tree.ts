import type { ScopeRef } from '@prdash/contracts';
import type { ScopeTree } from '../domain/settings.js';

const GLOBAL_SCOPE: ScopeRef = { level: 'global', key: 'global' };

/** A scope tree held in memory, for tests. The sync section's `scope_node` table implements the same port. */
export function createMemoryScopeTree(): ScopeTree & { add(scope: ScopeRef, parent: ScopeRef): void } {
  const parents = new Map<string, ScopeRef>();
  return {
    add(scope, parent) {
      parents.set(scope.key, parent);
    },
    path(scope) {
      const out: ScopeRef[] = [];
      let at: ScopeRef | undefined = scope;
      const seen = new Set<string>();
      while (at !== undefined && at.level !== 'global' && !seen.has(at.key)) {
        seen.add(at.key);
        out.push(at);
        at = parents.get(at.key);
      }
      out.push(GLOBAL_SCOPE);
      return Promise.resolve(out);
    },
  };
}

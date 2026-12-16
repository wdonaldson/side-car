import type { ScopeRef } from '@prdash/contracts';
import type { ScopeTree } from '../domain/settings.js';

const GLOBAL_SCOPE: ScopeRef = { level: 'global', key: 'global' };

/**
 * A scope tree read off the natural key, for the worker until the sync section's `scope_node` table implements the same
 * port. The chain goes up by dropping the last `/` part of the key. The first part of a key (`gh:github.com`) is the
 * source; the parts in between are orgs (and, for Azure DevOps, projects). A key with no `/` and no `:` is taken as an org.
 */
export function createKeyScopeTree(): ScopeTree {
  return {
    path(scope) {
      if (scope.level === 'global') return Promise.resolve([GLOBAL_SCOPE]);
      const out: ScopeRef[] = [scope];
      const parts = scope.key.split('/');
      const hasSource = parts[0]?.includes(':') === true;
      for (let n = parts.length - 1; n >= 1; n--) {
        const level = n === 1 && hasSource ? 'source' : 'org';
        out.push({ level, key: parts.slice(0, n).join('/') });
      }
      out.push(GLOBAL_SCOPE);
      return Promise.resolve(out);
    },
  };
}

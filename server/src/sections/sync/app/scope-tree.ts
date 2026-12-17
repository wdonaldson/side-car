import type { ScopeNodeRow, ScopeRef, SourceStore } from '@prdash/contracts';
import type { ScopeTree } from '../../settings/index.js';

const GLOBAL_SCOPE: ScopeRef = { level: 'global', key: 'global' };
const MAX_DEPTH = 16;

/** Where a node sits in the settings tree: a project is an org, because settings know four levels, not five. */
const levelOf = (node: Pick<ScopeNodeRow, 'level'>): ScopeRef['level'] => (node.level === 'repo' ? 'repo' : 'org');

export interface ScopeNodeTreeDeps {
  sources: Pick<SourceStore, 'list' | 'node'>;
  /** Whose sources the tree knows: the one local user in phase 1. */
  ownerId: string;
}

/**
 * The settings `ScopeTree` over `scope_node` (plan D4): a repo's chain is its parent nodes, then its source, then Global, so
 * `sync.excluded` set on an org reaches every repo under it and one repo can say otherwise. It replaces the tree that read
 * the chain off the key.
 *
 * A scope with no node yet (a setting made before the first discovery, or for a repo created since) still gets a chain: the
 * source is the owner's source whose id the key starts with, and the parts between are orgs. That is the same guess the
 * key-reading tree made, now anchored on real source ids, so Azure DevOps (whose source id has the organisation in it) is right.
 */
export function createScopeNodeTree(deps: ScopeNodeTreeDeps): ScopeTree {
  const { sources, ownerId } = deps;

  async function fromNodes(scope: ScopeRef, first: ScopeNodeRow): Promise<ScopeRef[] | undefined> {
    const out: ScopeRef[] = [scope];
    let node: ScopeNodeRow | undefined = first;
    for (let depth = 0; node !== undefined && depth < MAX_DEPTH; depth++) {
      if (node.parent === null) {
        out.push({ level: 'source', key: node.sourceId }, GLOBAL_SCOPE);
        return out;
      }
      const parent: ScopeNodeRow | undefined = await sources.node(node.parent);
      if (parent === undefined) {
        // The parent was forgotten: keep the key's own chain rather than skip a level a setting might sit on.
        out.push({ level: 'org', key: node.parent }, { level: 'source', key: node.sourceId }, GLOBAL_SCOPE);
        return out;
      }
      out.push({ level: levelOf(parent), key: parent.naturalKey });
      node = parent;
    }
    return undefined;
  }

  async function fromKey(scope: ScopeRef): Promise<ScopeRef[]> {
    const ids = (await sources.list(ownerId)).map((s) => s.id).filter((id) => scope.key === id || scope.key.startsWith(`${id}/`));
    const sourceId = ids.sort((a, b) => b.length - a.length)[0];
    const out: ScopeRef[] = [scope];
    if (sourceId === undefined) {
      // A key that names no known source: the intermediate keys by their `/`, as far as there are any.
      const parts = scope.key.split('/');
      for (let n = parts.length - 1; n >= 1; n--) out.push({ level: 'org', key: parts.slice(0, n).join('/') });
      out.push(GLOBAL_SCOPE);
      return out;
    }
    if (scope.key !== sourceId) {
      const parts = scope.key.split('/');
      const floor = sourceId.split('/').length + 1; // ancestors strictly below the source
      for (let n = parts.length - 1; n >= floor; n--) out.push({ level: 'org', key: parts.slice(0, n).join('/') });
      out.push({ level: 'source', key: sourceId });
    }
    out.push(GLOBAL_SCOPE);
    return out;
  }

  return {
    async path(scope) {
      if (scope.level === 'global') return [GLOBAL_SCOPE];
      if (scope.level === 'source') return [scope, GLOBAL_SCOPE];
      const node = await sources.node(scope.key);
      return (node === undefined ? undefined : await fromNodes(scope, node)) ?? (await fromKey(scope));
    },
  };
}

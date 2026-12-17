import type { Principal, ScopeNodeRow, ScopeRef, SourceRow, SourceStore } from '@prdash/contracts';
import type { Settings } from '../../settings/index.js';
import { SYNC_KEYS } from '../domain/settings.js';
import { SourceError } from './sources.js';

/**
 * What the Sources panel shows of each node and how its toggle works (F01 US4, T025). The state is the `sync.excluded` setting
 * through the cascade (an org's exclusion reaches its repos, a repo can say otherwise); nothing here is stored apart from it.
 */
export interface NodeExclusion {
  /** The resolved value: whether sync leaves this node alone. */
  excluded: boolean;
  /** True when the value is set on this node itself, not inherited. */
  own: boolean;
  /** Where the value comes from when it is not this node's own: the org, source or settings above it. */
  by?: { key: string; name: string; level: 'source' | 'org' | 'repo' | 'global' };
}

export interface Exclusions {
  /** The state of each node of a source, by node key. */
  describe(source: Pick<SourceRow, 'id' | 'displayName'>, nodes: readonly ScopeNodeRow[]): Promise<Map<string, NodeExclusion>>;
  /** Excludes or includes one node of a source. Throws `not-found` for a key that is not one of its nodes. */
  set(sourceId: string, key: string, excluded: boolean): Promise<void>;
}

export interface ExclusionsDeps {
  settings: Pick<Settings, 'resolver' | 'set' | 'reset'>;
  principal: Principal;
  sources: Pick<SourceStore, 'get' | 'nodes'>;
}

/** A project is an org to the settings tree: it has five levels, they have four. */
const scopeOf = (n: Pick<ScopeNodeRow, 'level' | 'naturalKey'>): ScopeRef => ({ level: n.level === 'repo' ? 'repo' : 'org', key: n.naturalKey });

export function createExclusions(deps: ExclusionsDeps): Exclusions {
  const { settings, principal, sources } = deps;
  const resolve = async (scope: ScopeRef) => settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, principal);

  return {
    async describe(source, nodes) {
      const names = new Map(nodes.map((n) => [n.naturalKey, n.name]));
      const out = new Map<string, NodeExclusion>();
      for (const node of nodes) {
        const r = await resolve(scopeOf(node));
        const from = r.from;
        const own = from !== 'default' && from.key === node.naturalKey;
        const by =
          from === 'default' || own
            ? undefined
            : {
                key: from.key,
                level: from.level,
                name: from.level === 'source' ? source.displayName : from.level === 'global' ? 'your settings' : (names.get(from.key) ?? from.key.split('/').pop() ?? from.key),
              };
        out.set(node.naturalKey, { excluded: r.value, own, ...(by === undefined ? {} : { by }) });
      }
      return out;
    },

    async set(sourceId, key, excluded) {
      if ((await sources.get(sourceId)) === undefined) throw new SourceError('not-found', 'That source is not connected.');
      const node = (await sources.nodes(sourceId)).find((n) => n.naturalKey === key);
      if (node === undefined) throw new SourceError('not-found', 'That organisation, project or repository is not under this source.');
      const scope = scopeOf(node);
      // Drop what is set here, then keep a value only when the layers above would not give it: no override stays that says nothing new.
      await settings.reset(SYNC_KEYS.excluded, scope, principal);
      if ((await resolve(scope)).value !== excluded) await settings.set(SYNC_KEYS.excluded, scope, excluded, principal);
    },
  };
}

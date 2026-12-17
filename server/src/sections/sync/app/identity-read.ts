import type { SourceGroupRow, SourceIdentityRow, SourceIdentityStore, SourceRow, SourceStore } from '@prdash/contracts';

/** What sync knows about one source's credential: who it is and the groups it belongs to. */
export interface SourceIdentityView {
  source: Pick<SourceRow, 'id' | 'platform' | 'displayName'>;
  identity: SourceIdentityRow;
  groups: SourceGroupRow[];
}

export interface IdentityReader {
  /** The owner's sources that have a recorded identity, in the order they were added. A source nothing was recorded for is left out. */
  read(ownerId: string): Promise<SourceIdentityView[]>;
}

/**
 * The door `directory` uses to read the identity tables (plan D6): it reads through sync's `index.ts` and never touches
 * sync's tables or stores, and sync never calls it back.
 */
export function createIdentityReader(deps: { stores: { sources: Pick<SourceStore, 'list'>; identities: Pick<SourceIdentityStore, 'get' | 'groups'> } }): IdentityReader {
  const { sources, identities } = deps.stores;
  return {
    async read(ownerId) {
      const out: SourceIdentityView[] = [];
      for (const source of await sources.list(ownerId)) {
        const identity = await identities.get(source.id);
        if (identity === undefined) continue;
        out.push({ source: { id: source.id, platform: source.platform, displayName: source.displayName }, identity, groups: await identities.groups(source.id) });
      }
      return out;
    },
  };
}

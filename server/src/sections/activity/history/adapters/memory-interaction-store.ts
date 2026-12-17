import type { InteractionRecord, InteractionStore } from '@prdash/contracts';

/** An in-memory interaction store for tests and `dev:mock`: copies in and out. */
export function createMemoryInteractionStore(): InteractionStore {
  const rows = new Map<string, InteractionRecord>();
  const key = (r: Pick<InteractionRecord, 'ownerId' | 'prKey' | 'id'>): string => `${r.ownerId}\u0000${r.prKey}\u0000${r.id}`;
  return {
    record(row) {
      if (!rows.has(key(row))) rows.set(key(row), { ...row });
      return Promise.resolve();
    },
    list(ownerId, prKey) {
      return Promise.resolve([...rows.values()].filter((r) => r.ownerId === ownerId && r.prKey === prKey).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).map((r) => ({ ...r })));
    },
  };
}

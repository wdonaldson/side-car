import type { ClosedPrRow, ClosedPrStore } from '../domain/closed-pr.js';

const copy = (row: ClosedPrRow): ClosedPrRow => structuredClone(row);

/** An in-memory closed-PR store for tests and `dev:mock`: copies in and out. */
export function createMemoryClosedPrStore(): ClosedPrStore {
  const rows = new Map<string, ClosedPrRow>();
  const key = (ownerId: string, prKey: string): string => `${ownerId}\u0000${prKey}`;
  return {
    put(row) {
      rows.set(key(row.ownerId, row.prKey), copy(row));
      return Promise.resolve();
    },
    get(ownerId, prKey) {
      const row = rows.get(key(ownerId, prKey));
      return Promise.resolve(row === undefined ? undefined : copy(row));
    },
    list(ownerId) {
      return Promise.resolve([...rows.values()].filter((r) => r.ownerId === ownerId).map(copy));
    },
    remove(ownerId, prKey) {
      return Promise.resolve(rows.delete(key(ownerId, prKey)));
    },
    prune(ownerId, before) {
      let removed = 0;
      for (const [k, r] of rows) {
        if (r.ownerId === ownerId && r.closedAt < before) {
          rows.delete(k);
          removed += 1;
        }
      }
      return Promise.resolve(removed);
    },
  };
}

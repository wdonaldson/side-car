import type { OverrideRow, SettingsStore } from '../domain/store.js';

/** An in-memory settings store for tests and `dev:mock`: copies in and out. */
export function createMemorySettingsStore(): SettingsStore {
  const rows: OverrideRow[] = [];
  const same = (r: OverrideRow, ownerId: string, scopeKey: string, key: string, itemId: string): boolean =>
    r.ownerId === ownerId && r.scopeKey === scopeKey && r.key === key && r.itemId === itemId;
  const copy = (r: OverrideRow): OverrideRow => ({ ...r, value: structuredClone(r.value) });
  return {
    list: (ownerId, key, scopeKeys) => Promise.resolve(rows.filter((r) => r.ownerId === ownerId && r.key === key && scopeKeys.includes(r.scopeKey)).map(copy)),
    listAll: (ownerId) => Promise.resolve(rows.filter((r) => r.ownerId === ownerId).map(copy)),
    put(row) {
      const at = rows.findIndex((r) => same(r, row.ownerId, row.scopeKey, row.key, row.itemId));
      const old = at < 0 ? undefined : rows[at];
      if (at < 0) rows.push(copy(row));
      else rows[at] = copy({ ...row, id: old?.id ?? row.id });
      return Promise.resolve(old === undefined ? undefined : copy(old));
    },
    remove(ownerId, scopeKey, key, itemId) {
      const at = rows.findIndex((r) => same(r, ownerId, scopeKey, key, itemId));
      if (at < 0) return Promise.resolve(undefined);
      const [gone] = rows.splice(at, 1);
      return Promise.resolve(gone === undefined ? undefined : copy(gone));
    },
  };
}

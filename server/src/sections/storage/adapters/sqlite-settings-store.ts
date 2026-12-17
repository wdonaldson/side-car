import type { OverrideRow, ScopeLevel, SettingsStore } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

interface Raw {
  id: string; owner_id: string; scope_ref: string; layer: string; key: string; item_id: string; value: string; updated_at: number; updated_by: string;
}

const toRow = (r: Raw): OverrideRow => ({
  id: r.id, ownerId: r.owner_id, scopeKey: r.scope_ref, layer: r.layer as ScopeLevel, key: r.key, itemId: r.item_id,
  value: JSON.parse(r.value) as unknown, updatedAt: r.updated_at, updatedBy: r.updated_by,
});

/**
 * Settings overrides over the `setting_override` table: one row per (owner, scope, key, item), `value` as JSON text. A put
 * on an existing row updates it in place, so it keeps its id and its place in `listAll`'s order.
 */
export function createSqliteSettingsStore(db: Database.Database): SettingsStore {
  return promisified<SettingsStore>(createSqliteSettingsTx(db));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteSettingsTx(db: Database.Database): Sync<SettingsStore> {
  const one = db.prepare('SELECT * FROM setting_override WHERE owner_id = ? AND scope_ref = ? AND key = ? AND item_id = ?');
  const all = db.prepare('SELECT * FROM setting_override WHERE owner_id = ? ORDER BY rowid');
  const insert = db.prepare(
    `INSERT INTO setting_override (id, owner_id, scope_ref, layer, key, item_id, value, updated_at, updated_by)
     VALUES (@id, @ownerId, @scopeKey, @layer, @key, @itemId, @value, @updatedAt, @updatedBy)`,
  );
  const update = db.prepare('UPDATE setting_override SET layer = @layer, value = @value, updated_at = @updatedAt, updated_by = @updatedBy WHERE owner_id = @ownerId AND scope_ref = @scopeKey AND key = @key AND item_id = @itemId');
  const del = db.prepare('DELETE FROM setting_override WHERE owner_id = ? AND scope_ref = ? AND key = ? AND item_id = ?');

  const put = db.transaction((row: OverrideRow): OverrideRow | undefined => {
    const old = one.get(row.ownerId, row.scopeKey, row.key, row.itemId) as Raw | undefined;
    const params = { ...row, value: JSON.stringify(row.value) };
    if (old === undefined) insert.run(params);
    else update.run(params);
    return old === undefined ? undefined : toRow(old);
  });
  const remove = db.transaction((ownerId: string, scopeKey: string, key: string, itemId: string): OverrideRow | undefined => {
    const old = one.get(ownerId, scopeKey, key, itemId) as Raw | undefined;
    if (old === undefined) return undefined;
    del.run(ownerId, scopeKey, key, itemId);
    return toRow(old);
  });

  return {
    list: (ownerId, key, scopeKeys) => {
      if (scopeKeys.length === 0) return [];
      const marks = scopeKeys.map(() => '?').join(', ');
      const rows = db.prepare(`SELECT * FROM setting_override WHERE owner_id = ? AND key = ? AND scope_ref IN (${marks}) ORDER BY rowid`).all(ownerId, key, ...scopeKeys) as Raw[];
      return rows.map(toRow);
    },
    listAll: (ownerId) => (all.all(ownerId) as Raw[]).map(toRow),
    put: (row) => put.immediate(row),
    remove: (ownerId, scopeKey, key, itemId) => remove.immediate(ownerId, scopeKey, key, itemId),
  };
}

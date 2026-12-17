import type { SourceGroupRow, SourceIdentityRow, SourceIdentityStore, SourceRow, SourceStore, ScopeNodeRow } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

interface RawSource {
  id: string; owner_id: string; platform: string; base_url: string; edition: string; display_name: string;
  added_at: number; last_discovered_at: number | null; access: string;
}
interface RawNode {
  natural_key: string; source_id: string; level: string; parent: string | null; platform_id: string; name: string;
  default_branch: string | null; archived: number; seen_at: number; access: string;
}
interface RawIdentity {
  source_id: string; login: string; platform_user_id: string; email: string | null; email_verified: number | null;
  display_name: string | null; kind: string; groups_readable: number | null; scopes_seen: string; observed_at: number;
}
interface RawGroup { source_id: string; group_ref: string; name: string; kind: string; parent: string | null; members: string | null; observed_at: number }

const flag = (v: number | null): boolean | null => (v === null ? null : v === 1);
const bit = (v: boolean | null): number | null => (v === null ? null : v ? 1 : 0);

const toSource = (r: RawSource): SourceRow => ({
  id: r.id, ownerId: r.owner_id, platform: r.platform as SourceRow['platform'], baseUrl: r.base_url, edition: r.edition,
  displayName: r.display_name, addedAt: r.added_at, lastDiscoveredAt: r.last_discovered_at, access: r.access as SourceRow['access'],
});
const toNode = (r: RawNode): ScopeNodeRow => ({
  naturalKey: r.natural_key, sourceId: r.source_id, level: r.level as ScopeNodeRow['level'], parent: r.parent, platformId: r.platform_id,
  name: r.name, defaultBranch: r.default_branch, archived: r.archived === 1, seenAt: r.seen_at, access: r.access as ScopeNodeRow['access'],
});

/**
 * `source` and `scope_node` (owner: sync). Every write is synchronous underneath, so a call made on the job queue's connection
 * inside its transaction becomes part of it; a batch (`putNodes`) is its own transaction otherwise. Removing a source cascades to
 * everything cached under it through the foreign keys.
 */
export function createSqliteSourceStore(deps: { db: Database.Database }): SourceStore {
  return promisified<SourceStore>(createSqliteSourceTx(deps));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteSourceTx(deps: { db: Database.Database }): Sync<SourceStore> {
  const { db } = deps;
  const upsert = db.prepare(
    `INSERT INTO source (id, owner_id, platform, base_url, edition, display_name, added_at, last_discovered_at, access)
     VALUES (@id, @ownerId, @platform, @baseUrl, @edition, @displayName, @addedAt, @lastDiscoveredAt, @access)
     ON CONFLICT (id) DO UPDATE SET owner_id = excluded.owner_id, platform = excluded.platform, base_url = excluded.base_url,
       edition = excluded.edition, display_name = excluded.display_name, added_at = excluded.added_at,
       last_discovered_at = excluded.last_discovered_at, access = excluded.access`,
  );
  const getOne = db.prepare('SELECT * FROM source WHERE id = ?');
  const listOwn = db.prepare('SELECT * FROM source WHERE owner_id = ? ORDER BY added_at, id');
  const del = db.prepare('DELETE FROM source WHERE id = ?');

  const byPlatformId = db.prepare('SELECT natural_key FROM scope_node WHERE source_id = ? AND platform_id = ?');
  const insertNode = db.prepare(
    `INSERT INTO scope_node (natural_key, source_id, level, parent, platform_id, name, default_branch, archived, seen_at, access)
     VALUES (@naturalKey, @sourceId, @level, @parent, @platformId, @name, @defaultBranch, @archived, @seenAt, @access)
     ON CONFLICT (natural_key) DO UPDATE SET source_id = excluded.source_id, level = excluded.level, parent = excluded.parent,
       platform_id = excluded.platform_id, name = excluded.name, default_branch = excluded.default_branch,
       archived = excluded.archived, seen_at = excluded.seen_at, access = excluded.access`,
  );
  const rekeyNode = db.prepare('UPDATE scope_node SET natural_key = ? WHERE natural_key = ?');
  const rekeyChildren = db.prepare('UPDATE scope_node SET parent = ? WHERE parent = ? AND source_id = ?');
  const rekeyPrs = db.prepare('UPDATE pull_request SET scope_key = ? WHERE scope_key = ? AND source_id = ?');
  const nodesOf = db.prepare('SELECT * FROM scope_node WHERE source_id = ? ORDER BY natural_key');
  const nodeOne = db.prepare('SELECT * FROM scope_node WHERE natural_key = ?');
  const forget = db.prepare('DELETE FROM scope_node WHERE source_id = ? AND seen_at < ?');

  const putNodes = db.transaction((nodes: readonly ScopeNodeRow[]) => {
    for (const n of nodes) {
      const held = (byPlatformId.get(n.sourceId, n.platformId) as { natural_key: string } | undefined)?.natural_key;
      if (held !== undefined && held !== n.naturalKey) {
        // The same node under a new key (renamed or transferred): keep the row, move its children and PRs with it.
        const clash = nodeOne.get(n.naturalKey) as RawNode | undefined;
        if (clash !== undefined) throw new Error(`scope node ${n.naturalKey} is already held by another platform id`);
        rekeyNode.run(n.naturalKey, held);
        rekeyChildren.run(n.naturalKey, held, n.sourceId);
        rekeyPrs.run(n.naturalKey, held, n.sourceId);
      }
      insertNode.run({ ...n, archived: n.archived ? 1 : 0 });
    }
  });

  return {
    put: (row) => void upsert.run(row),
    get: (id) => {
    const r = getOne.get(id) as RawSource | undefined;
    return r === undefined ? undefined : toSource(r);
  },
    list: (ownerId) => (listOwn.all(ownerId) as RawSource[]).map(toSource),
    remove: (id) => {
      del.run(id);
    },
    putNodes: (nodes) => putNodes(nodes),
    nodes: (sourceId) => (nodesOf.all(sourceId) as RawNode[]).map(toNode),
    node: (key) => {
    const r = nodeOne.get(key) as RawNode | undefined;
    return r === undefined ? undefined : toNode(r);
  },
    forgetNodes: (sourceId, seenBefore) => forget.run(sourceId, seenBefore).changes,
  };
}

/** `source_identity` and `source_group` (owner: sync): what each credential says about itself, for `directory` to read. */
export function createSqliteSourceIdentityStore(deps: { db: Database.Database }): SourceIdentityStore {
  return promisified<SourceIdentityStore>(createSqliteSourceIdentityTx(deps));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteSourceIdentityTx(deps: { db: Database.Database }): Sync<SourceIdentityStore> {
  const { db } = deps;
  const upsert = db.prepare(
    `INSERT INTO source_identity (source_id, login, platform_user_id, email, email_verified, display_name, kind, groups_readable, scopes_seen, observed_at)
     VALUES (@sourceId, @login, @platformUserId, @email, @emailVerified, @displayName, @kind, @groupsReadable, @scopesSeen, @observedAt)
     ON CONFLICT (source_id) DO UPDATE SET login = excluded.login, platform_user_id = excluded.platform_user_id, email = excluded.email,
       email_verified = excluded.email_verified, display_name = excluded.display_name, kind = excluded.kind,
       groups_readable = excluded.groups_readable, scopes_seen = excluded.scopes_seen, observed_at = excluded.observed_at`,
  );
  const getOne = db.prepare('SELECT * FROM source_identity WHERE source_id = ?');
  const dropGroups = db.prepare('DELETE FROM source_group WHERE source_id = ?');
  const addGroup = db.prepare(
    `INSERT INTO source_group (source_id, group_ref, name, kind, parent, members, observed_at)
     VALUES (@sourceId, @groupRef, @name, @kind, @parent, @members, @observedAt)
     ON CONFLICT (source_id, group_ref) DO UPDATE SET name = excluded.name, kind = excluded.kind, parent = excluded.parent,
       members = excluded.members, observed_at = excluded.observed_at`,
  );
  const groupsOf = db.prepare('SELECT * FROM source_group WHERE source_id = ? ORDER BY group_ref');

  const replace = db.transaction((sourceId: string, groups: readonly SourceGroupRow[]) => {
    dropGroups.run(sourceId);
    for (const g of groups) addGroup.run({ ...g, sourceId, members: g.members === null ? null : JSON.stringify(g.members) });
  });

  return {
    put: (row) => {
      upsert.run({
        ...row, emailVerified: bit(row.emailVerified), groupsReadable: bit(row.groupsReadable), scopesSeen: JSON.stringify(row.scopesSeen),
      });
    },
    get: (sourceId) => {
      const r = getOne.get(sourceId) as RawIdentity | undefined;
      if (r === undefined) return undefined;
      const row: SourceIdentityRow = {
        sourceId: r.source_id, login: r.login, platformUserId: r.platform_user_id, email: r.email, emailVerified: flag(r.email_verified),
        displayName: r.display_name, kind: r.kind as SourceIdentityRow['kind'], groupsReadable: flag(r.groups_readable),
        scopesSeen: JSON.parse(r.scopes_seen) as string[], observedAt: r.observed_at,
      };
      return row;
    },
    replaceGroups: (sourceId, groups) => replace(sourceId, groups),
    groups: (sourceId) =>
      (groupsOf.all(sourceId) as RawGroup[]).map((r): SourceGroupRow => ({
        sourceId: r.source_id, groupRef: r.group_ref, name: r.name, kind: r.kind as SourceGroupRow['kind'], parent: r.parent,
        members: r.members === null ? null : (JSON.parse(r.members) as string[]), observedAt: r.observed_at,
      })),
  };
}

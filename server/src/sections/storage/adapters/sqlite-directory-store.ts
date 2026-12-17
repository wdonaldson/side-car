import type { AccountKey, AccountKind, DirectoryStore, LinkKind, LinkRefusalRow, PersonAccountRow, PersonRow, PlatformAccountRow, RepoAccessRow, TeamRow } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

interface RawAccount {
  source_id: string; platform_user_id: string; owner_id: string; login: string; display_name: string | null; email: string | null;
  email_verified: number | null; kind: string; is_me_for: string | null; first_seen_at: number; last_seen_at: number;
}
interface RawLink { person_id: string; source_id: string; platform_user_id: string; owner_id: string; link_kind: string; confirmed_at: number }
interface RawRefusal { owner_id: string; source_a: string; user_a: string; source_b: string; user_b: string; refused_at: number }
interface RawTeam { id: string; owner_id: string; source_id: string; group_ref: string; name: string; kind: string; parent: string | null }

const bool = (v: number | null): boolean | null => (v === null ? null : v === 1);
const num = (v: boolean | null): number | null => (v === null ? null : v ? 1 : 0);
const toAccount = (r: RawAccount): PlatformAccountRow => ({
  ownerId: r.owner_id, sourceId: r.source_id, platformUserId: r.platform_user_id, login: r.login, displayName: r.display_name, email: r.email,
  emailVerified: bool(r.email_verified), kind: r.kind as AccountKind, isMeFor: r.is_me_for, firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at,
});
const toLink = (r: RawLink): PersonAccountRow => ({
  ownerId: r.owner_id, personId: r.person_id, sourceId: r.source_id, platformUserId: r.platform_user_id, linkKind: r.link_kind as LinkKind, confirmedAt: r.confirmed_at,
});
const toTeam = (r: RawTeam): TeamRow => ({ id: r.id, ownerId: r.owner_id, sourceId: r.source_id, groupRef: r.group_ref, name: r.name, kind: r.kind as TeamRow['kind'], parent: r.parent });

/** An account pair in one fixed order, so the same pair is one row whichever way round it was named. */
const ordered = (a: AccountKey, b: AccountKey): [AccountKey, AccountKey] => {
  const ka = `${a.sourceId}\u0000${a.platformUserId}`;
  const kb = `${b.sourceId}\u0000${b.platformUserId}`;
  return ka <= kb ? [a, b] : [b, a];
};

/**
 * The directory over its seven tables (F01 US6, plan D6): accounts by source, one person per account, remembered
 * refusals, teams with members and the repos an account sees. Removing a source cascades through all of it.
 */
export function createSqliteDirectoryStore(db: Database.Database): DirectoryStore {
  return promisified<DirectoryStore>(createSqliteDirectoryTx(db));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteDirectoryTx(db: Database.Database): Sync<DirectoryStore> {
  const putAccount = db.prepare(
    `INSERT INTO platform_account (source_id, platform_user_id, owner_id, login, display_name, email, email_verified, kind, is_me_for, first_seen_at, last_seen_at)
     VALUES (@sourceId, @platformUserId, @ownerId, @login, @displayName, @email, @emailVerified, @kind, @isMeFor, @firstSeenAt, @lastSeenAt)
     ON CONFLICT (source_id, platform_user_id) DO UPDATE SET owner_id = excluded.owner_id, login = excluded.login, display_name = excluded.display_name,
       email = excluded.email, email_verified = excluded.email_verified, kind = excluded.kind, is_me_for = excluded.is_me_for, last_seen_at = excluded.last_seen_at`,
  );
  const getAccount = db.prepare('SELECT * FROM platform_account WHERE source_id = ? AND platform_user_id = ?');
  const listAccounts = db.prepare('SELECT * FROM platform_account WHERE owner_id = ? ORDER BY source_id, login, platform_user_id');
  const clearMe = db.prepare('UPDATE platform_account SET is_me_for = NULL WHERE source_id = ?');
  const markMe = db.prepare('UPDATE platform_account SET is_me_for = ? WHERE source_id = ? AND platform_user_id = ?');
  const teamRefs = db.prepare('SELECT id, group_ref FROM team WHERE owner_id = ? AND source_id = ?');
  const delTeam = db.prepare('DELETE FROM team WHERE id = ?');
  const putPerson = db.prepare('INSERT INTO person (id, owner_id, display_name) VALUES (@id, @ownerId, @displayName) ON CONFLICT (id) DO UPDATE SET owner_id = excluded.owner_id, display_name = excluded.display_name');
  const getPerson = db.prepare('SELECT * FROM person WHERE id = ?');
  const listPeople = db.prepare('SELECT * FROM person WHERE owner_id = ? ORDER BY id');
  const delPerson = db.prepare('DELETE FROM person WHERE id = ?');
  const unlinkAccount = db.prepare('DELETE FROM person_account WHERE source_id = ? AND platform_user_id = ?');
  const insertLink = db.prepare(
    'INSERT INTO person_account (person_id, source_id, platform_user_id, owner_id, link_kind, confirmed_at) VALUES (@personId, @sourceId, @platformUserId, @ownerId, @linkKind, @confirmedAt)',
  );
  const listLinks = db.prepare('SELECT * FROM person_account WHERE owner_id = ? ORDER BY source_id, platform_user_id');
  const putRefusal = db.prepare(
    `INSERT INTO link_refusal (owner_id, source_a, user_a, source_b, user_b, refused_at) VALUES (@ownerId, @sourceA, @userA, @sourceB, @userB, @refusedAt)
     ON CONFLICT (owner_id, source_a, user_a, source_b, user_b) DO UPDATE SET refused_at = excluded.refused_at`,
  );
  const listRefusals = db.prepare('SELECT * FROM link_refusal WHERE owner_id = ? ORDER BY source_a, user_a, source_b, user_b');
  const delRefusal = db.prepare('DELETE FROM link_refusal WHERE source_a = ? AND user_a = ? AND source_b = ? AND user_b = ?');
  const findTeam = db.prepare('SELECT * FROM team WHERE owner_id = ? AND source_id = ? AND group_ref = ?');
  const insertTeam = db.prepare('INSERT INTO team (id, owner_id, source_id, group_ref, name, kind, parent) VALUES (@id, @ownerId, @sourceId, @groupRef, @name, @kind, @parent)');
  const updateTeam = db.prepare('UPDATE team SET name = @name, kind = @kind, parent = @parent WHERE id = @id');
  const getTeam = db.prepare('SELECT * FROM team WHERE id = ?');
  const listTeams = db.prepare('SELECT * FROM team WHERE owner_id = ? ORDER BY source_id, name, id');
  const clearMembers = db.prepare('DELETE FROM membership WHERE team_id = ?');
  const insertMember = db.prepare('INSERT INTO membership (team_id, source_id, platform_user_id) VALUES (?, ?, ?)');
  const listMembers = db.prepare('SELECT source_id, platform_user_id FROM membership WHERE team_id = ? ORDER BY source_id, platform_user_id');
  const teamsOf = db.prepare('SELECT t.* FROM team t JOIN membership m ON m.team_id = t.id WHERE m.source_id = ? AND m.platform_user_id = ? ORDER BY t.name, t.id');
  const clearAccess = db.prepare('DELETE FROM repo_access WHERE source_id = ? AND platform_user_id = ?');
  const insertAccess = db.prepare('INSERT INTO repo_access (source_id, platform_user_id, repo_key, seen_at) VALUES (?, ?, ?, ?)');
  const listAccess = db.prepare('SELECT source_id, platform_user_id, repo_key, seen_at FROM repo_access WHERE source_id = ? AND platform_user_id = ? ORDER BY repo_key');
  const seeing = db.prepare('SELECT platform_user_id FROM repo_access WHERE source_id = ? AND repo_key = ? ORDER BY platform_user_id');

  const inTx = <A extends unknown[], R>(fn: (...a: A) => R) => db.transaction(fn);
  const setMembers = inTx((teamId: string, members: readonly AccountKey[]): void => {
    if (getTeam.get(teamId) === undefined) throw new Error(`No team ${teamId}.`);
    clearMembers.run(teamId);
    for (const m of members) insertMember.run(teamId, m.sourceId, m.platformUserId);
  });
  const setAccess = inTx((sourceId: string, platformUserId: string, repoKeys: readonly string[], seenAt: number): void => {
    clearAccess.run(sourceId, platformUserId);
    for (const repoKey of new Set(repoKeys)) insertAccess.run(sourceId, platformUserId, repoKey, seenAt);
  });
  const setMe = inTx((ownerId: string, sourceId: string, platformUserId: string | null): void => {
    clearMe.run(sourceId);
    if (platformUserId === null) return;
    if (markMe.run(ownerId, sourceId, platformUserId).changes === 0) throw new Error(`No account ${platformUserId} on source ${sourceId}.`);
  });
  const retain = inTx((ownerId: string, sourceId: string, groupRefs: readonly string[]): number => {
    const keep = new Set(groupRefs);
    let removed = 0;
    for (const t of teamRefs.all(ownerId, sourceId) as { id: string; group_ref: string }[]) {
      if (keep.has(t.group_ref)) continue;
      delTeam.run(t.id);
      removed += 1;
    }
    return removed;
  });
  const link = inTx((row: PersonAccountRow): void => {
    unlinkAccount.run(row.sourceId, row.platformUserId);
    insertLink.run(row);
  });
  const putTeamTx = inTx((row: TeamRow): TeamRow => {
    const existing = findTeam.get(row.ownerId, row.sourceId, row.groupRef) as RawTeam | undefined;
    if (existing === undefined) insertTeam.run(row);
    else updateTeam.run({ id: existing.id, name: row.name, kind: row.kind, parent: row.parent });
    return toTeam(findTeam.get(row.ownerId, row.sourceId, row.groupRef) as RawTeam);
  });

  return {
    putAccount: (row) => void putAccount.run({ ...row, emailVerified: num(row.emailVerified) }),
    account: (sourceId, platformUserId) => {
      const r = getAccount.get(sourceId, platformUserId) as RawAccount | undefined;
      return r === undefined ? undefined : toAccount(r);
    },
    accounts: (ownerId) => (listAccounts.all(ownerId) as RawAccount[]).map(toAccount),

    setMe: (ownerId, sourceId, platformUserId) => setMe(ownerId, sourceId, platformUserId),

    putPerson: (row) => void putPerson.run(row),
    person: (id) => {
      const r = getPerson.get(id) as { id: string; owner_id: string; display_name: string } | undefined;
      return r === undefined ? undefined : ({ id: r.id, ownerId: r.owner_id, displayName: r.display_name } satisfies PersonRow);
    },
    people: (ownerId) => (listPeople.all(ownerId) as { id: string; owner_id: string; display_name: string }[]).map((r): PersonRow => ({ id: r.id, ownerId: r.owner_id, displayName: r.display_name })),
    removePerson: (id) => delPerson.run(id).changes > 0,

    link: (row) => link(row),
    unlink: (sourceId, platformUserId) => unlinkAccount.run(sourceId, platformUserId).changes > 0,
    links: (ownerId) => (listLinks.all(ownerId) as RawLink[]).map(toLink),

    refuse: (row) => {
      const [a, b] = ordered(row.a, row.b);
      putRefusal.run({ ownerId: row.ownerId, sourceA: a.sourceId, userA: a.platformUserId, sourceB: b.sourceId, userB: b.platformUserId, refusedAt: row.refusedAt });
    },
    refusals: (ownerId) =>
      (listRefusals.all(ownerId) as RawRefusal[]).map((r): LinkRefusalRow => ({
        ownerId: r.owner_id, a: { sourceId: r.source_a, platformUserId: r.user_a }, b: { sourceId: r.source_b, platformUserId: r.user_b }, refusedAt: r.refused_at,
      })),
    forgetRefusal: (a, b) => {
      const [x, y] = ordered(a, b);
      return delRefusal.run(x.sourceId, x.platformUserId, y.sourceId, y.platformUserId).changes > 0;
    },

    putTeam: (row) => putTeamTx(row),
    teams: (ownerId) => (listTeams.all(ownerId) as RawTeam[]).map(toTeam),
    retainTeams: (ownerId, sourceId, groupRefs) => retain(ownerId, sourceId, groupRefs),
    setMembers: (teamId, members) => setMembers(teamId, members),
    members: (teamId) =>
      (listMembers.all(teamId) as { source_id: string; platform_user_id: string }[]).map((r): AccountKey => ({ sourceId: r.source_id, platformUserId: r.platform_user_id })),
    teamsOf: (sourceId, platformUserId) => (teamsOf.all(sourceId, platformUserId) as RawTeam[]).map(toTeam),

    setRepoAccess: (sourceId, platformUserId, repoKeys, seenAt) => setAccess(sourceId, platformUserId, repoKeys, seenAt),
    repoAccess: (sourceId, platformUserId) =>
      (listAccess.all(sourceId, platformUserId) as { source_id: string; platform_user_id: string; repo_key: string; seen_at: number }[]).map(
        (r): RepoAccessRow => ({ sourceId: r.source_id, platformUserId: r.platform_user_id, repoKey: r.repo_key, seenAt: r.seen_at }),
      ),
    accountsSeeing: (sourceId, repoKey) => (seeing.all(sourceId, repoKey) as { platform_user_id: string }[]).map((r): AccountKey => ({ sourceId, platformUserId: r.platform_user_id })),
  };
}

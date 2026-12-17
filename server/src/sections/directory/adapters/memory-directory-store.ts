import type { AccountKey, DirectoryStore, LinkRefusalRow, PersonAccountRow, PersonRow, PlatformAccountRow, RepoAccessRow, TeamRow } from '../domain/directory.js';

const key = (a: AccountKey): string => `${a.sourceId}\u0000${a.platformUserId}`;
const pairKey = (a: AccountKey, b: AccountKey): string => [key(a), key(b)].sort().join('\u0001');
const copy = <T>(v: T): T => structuredClone(v);

/** An in-memory directory store for tests and `dev:mock`: copies in and out, and keeps the same rules as the SQLite one. */
export function createMemoryDirectoryStore(): DirectoryStore {
  const accounts = new Map<string, PlatformAccountRow>();
  const people = new Map<string, PersonRow>();
  const links = new Map<string, PersonAccountRow>();
  const refusals = new Map<string, LinkRefusalRow>();
  const teams = new Map<string, TeamRow>();
  const members = new Map<string, Map<string, AccountKey>>();
  const access = new Map<string, Map<string, RepoAccessRow>>();
  const need = (a: AccountKey): void => {
    if (!accounts.has(key(a))) throw new Error(`No account ${a.platformUserId} on source ${a.sourceId}.`);
  };
  const store: DirectoryStore = {
    putAccount(row) {
      const before = accounts.get(key(row));
      accounts.set(key(row), copy({ ...row, firstSeenAt: before?.firstSeenAt ?? row.firstSeenAt }));
      return Promise.resolve();
    },
    account: (sourceId, platformUserId) => Promise.resolve(copy(accounts.get(key({ sourceId, platformUserId })))),
    accounts: (ownerId) =>
      Promise.resolve([...accounts.values()].filter((a) => a.ownerId === ownerId).sort((x, y) => (x.sourceId + x.login < y.sourceId + y.login ? -1 : 1)).map(copy)),

    setMe(ownerId, sourceId, platformUserId) {
      if (platformUserId !== null) need({ sourceId, platformUserId });
      for (const [k, a] of accounts) {
        if (a.sourceId !== sourceId) continue;
        accounts.set(k, { ...a, isMeFor: a.platformUserId === platformUserId ? ownerId : null });
      }
      return Promise.resolve();
    },

    putPerson(row) {
      people.set(row.id, copy(row));
      return Promise.resolve();
    },
    person: (id) => Promise.resolve(copy(people.get(id))),
    people: (ownerId) => Promise.resolve([...people.values()].filter((p) => p.ownerId === ownerId).sort((x, y) => (x.id < y.id ? -1 : 1)).map(copy)),
    removePerson(id) {
      for (const [k, l] of links) if (l.personId === id) links.delete(k);
      return Promise.resolve(people.delete(id));
    },

    link(row) {
      need(row);
      if (!people.has(row.personId)) throw new Error(`No person ${row.personId}.`);
      links.set(key(row), copy(row));
      return Promise.resolve();
    },
    unlink: (sourceId, platformUserId) => Promise.resolve(links.delete(key({ sourceId, platformUserId }))),
    links: (ownerId) => Promise.resolve([...links.values()].filter((l) => l.ownerId === ownerId).sort((x, y) => (key(x) < key(y) ? -1 : 1)).map(copy)),

    refuse(row) {
      refusals.set(`${row.ownerId}\u0002${pairKey(row.a, row.b)}`, copy(row));
      return Promise.resolve();
    },
    refusals: (ownerId) => Promise.resolve([...refusals.values()].filter((r) => r.ownerId === ownerId).map(copy)),
    forgetRefusal(a, b) {
      let found = false;
      for (const [k, r] of refusals) {
        if (pairKey(r.a, r.b) === pairKey(a, b)) {
          refusals.delete(k);
          found = true;
        }
      }
      return Promise.resolve(found);
    },

    putTeam(row) {
      const existing = [...teams.values()].find((t) => t.ownerId === row.ownerId && t.sourceId === row.sourceId && t.groupRef === row.groupRef);
      const stored = { ...row, id: existing?.id ?? row.id };
      teams.set(stored.id, stored);
      return Promise.resolve(copy(stored));
    },
    teams: (ownerId) => Promise.resolve([...teams.values()].filter((t) => t.ownerId === ownerId).sort((x, y) => (x.sourceId + x.name < y.sourceId + y.name ? -1 : 1)).map(copy)),
    retainTeams(ownerId, sourceId, groupRefs) {
      const keep = new Set(groupRefs);
      let removed = 0;
      for (const [id, t] of teams) {
        if (t.ownerId !== ownerId || t.sourceId !== sourceId || keep.has(t.groupRef)) continue;
        teams.delete(id);
        members.delete(id);
        removed += 1;
      }
      return Promise.resolve(removed);
    },
    setMembers(teamId, list) {
      if (!teams.has(teamId)) throw new Error(`No team ${teamId}.`);
      list.forEach(need);
      members.set(teamId, new Map(list.map((m) => [key(m), { sourceId: m.sourceId, platformUserId: m.platformUserId }])));
      return Promise.resolve();
    },
    members: (teamId) => Promise.resolve([...(members.get(teamId)?.values() ?? [])].sort((x, y) => (key(x) < key(y) ? -1 : 1)).map(copy)),
    teamsOf(sourceId, platformUserId) {
      const k = key({ sourceId, platformUserId });
      return Promise.resolve([...teams.values()].filter((t) => members.get(t.id)?.has(k) === true).sort((x, y) => (x.name < y.name ? -1 : 1)).map(copy));
    },

    setRepoAccess(sourceId, platformUserId, repoKeys, seenAt) {
      need({ sourceId, platformUserId });
      access.set(key({ sourceId, platformUserId }), new Map(repoKeys.map((repoKey) => [repoKey, { sourceId, platformUserId, repoKey, seenAt }])));
      return Promise.resolve();
    },
    repoAccess: (sourceId, platformUserId) =>
      Promise.resolve([...(access.get(key({ sourceId, platformUserId }))?.values() ?? [])].sort((x, y) => (x.repoKey < y.repoKey ? -1 : 1)).map(copy)),
    accountsSeeing(sourceId, repoKey) {
      const out: AccountKey[] = [];
      for (const rows of access.values()) for (const r of rows.values()) if (r.sourceId === sourceId && r.repoKey === repoKey) out.push({ sourceId: r.sourceId, platformUserId: r.platformUserId });
      return Promise.resolve(out.sort((x, y) => (x.platformUserId < y.platformUserId ? -1 : 1)));
    },
  };
  // A rule broken is a rejected promise, as the SQLite store gives, never a throw out of the call.
  const guarded: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(store)) {
    guarded[name] = (...args: unknown[]): Promise<unknown> => {
      try {
        return (fn as (...a: unknown[]) => Promise<unknown>)(...args);
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      }
    };
  }
  return guarded as unknown as DirectoryStore;
}

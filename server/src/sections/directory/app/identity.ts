import type { IdentityReader, SourceIdentityView } from '../../sync/index.js';
import type { DirectoryStore, PlatformAccountRow } from '../domain/directory.js';

export interface IdentityBuilderDeps {
  store: DirectoryStore;
  /** Sync's door to the identity tables: the directory reads what sync recorded and never calls it back (plan D6). */
  reader: IdentityReader;
  /** The principal whose sources these are: the one "me" is on each of them. */
  ownerId: string;
  ulid: () => string;
}

export interface RefreshResult {
  /** Sources that had a recorded identity. */
  accounts: number;
  teams: number;
  /** Teams dropped because the credential no longer belongs to them. */
  removed: number;
}

export interface IdentityBuilder {
  /** Builds accounts, "me" and teams from what sync recorded. Idempotent: asking again with nothing new changes nothing. */
  refresh(): Promise<RefreshResult>;
}

/**
 * Identity in the directory (F01 T027, AC-F01-6.1, plan D6). For each source the credential is one account: a person's
 * credential is the owner's own account ("me") and a service or bot credential is its own account and never "me". The
 * teams the credential belongs to become teams, and the credential's account is a member of each team whose readable
 * member list names its login. Other members are not accounts the directory knows yet (they appear when their pull requests do).
 */
export function createIdentityBuilder(deps: IdentityBuilderDeps): IdentityBuilder {
  const { store, ownerId } = deps;

  async function one(view: SourceIdentityView): Promise<{ teams: number; removed: number }> {
    const { identity } = view;
    const sourceId = view.source.id;
    const account: PlatformAccountRow = {
      ownerId, sourceId, platformUserId: identity.platformUserId, login: identity.login, displayName: identity.displayName, email: identity.email,
      emailVerified: identity.emailVerified, kind: identity.kind, isMeFor: identity.kind === 'person' ? ownerId : null,
      firstSeenAt: identity.observedAt, lastSeenAt: identity.observedAt,
    };
    await store.putAccount(account);
    await store.setMe(ownerId, sourceId, account.isMeFor === null ? null : account.platformUserId);

    const login = identity.login.toLowerCase();
    for (const group of view.groups) {
      const team = await store.putTeam({ id: deps.ulid(), ownerId, sourceId, groupRef: group.groupRef, name: group.name, kind: group.kind, parent: group.parent });
      const mine = group.members !== null && group.members.some((m) => m.toLowerCase() === login);
      await store.setMembers(team.id, mine ? [{ sourceId, platformUserId: identity.platformUserId }] : []);
    }
    const removed = await store.retainTeams(ownerId, sourceId, view.groups.map((g) => g.groupRef));
    return { teams: view.groups.length, removed };
  }

  return {
    async refresh() {
      const views = await deps.reader.read(ownerId);
      const result: RefreshResult = { accounts: views.length, teams: 0, removed: 0 };
      for (const view of views) {
        const r = await one(view);
        result.teams += r.teams;
        result.removed += r.removed;
      }
      return result;
    },
  };
}

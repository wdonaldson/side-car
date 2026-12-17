import { describe, expect, it } from 'vitest';
import type { DirectoryStore, PlatformAccountRow } from '../domain/directory.js';

/**
 * The behaviour every directory store must have (F01 T026, AC-F01-6.1 to 6.3): accounts by source, one person per account,
 * remembered refusals, teams with members and the repos an account sees. Run it over each adapter from a `*.test.ts`
 * file; it is not a test itself. The sources `gh` and `ado` (owner `me`) must exist in the store's world, and `gh-other` (owner `you`).
 */
export const account = (over: Partial<PlatformAccountRow> & { sourceId: string; platformUserId: string }): PlatformAccountRow => ({
  ownerId: 'me', login: over.platformUserId, displayName: 'Riley "Quinn" O’Neil', email: 'riley@contoso.example', emailVerified: true, kind: 'person', isMeFor: null,
  firstSeenAt: 100, lastSeenAt: 100, ...over,
});

const GH = { sourceId: 'gh', platformUserId: 'g1' };
const ADO = { sourceId: 'ado', platformUserId: 'a1' };

export function directoryStoreSuite(label: string, make: () => DirectoryStore): void {
  async function seeded(): Promise<DirectoryStore> {
    const store = make();
    await store.putAccount(account({ ...GH, login: 'riley', isMeFor: 'me' }));
    await store.putAccount(account({ ...ADO, login: 'rquinn' }));
    await store.putAccount(account({ sourceId: 'gh', platformUserId: 'g2', login: 'ci-bot', kind: 'bot', email: null, emailVerified: null }));
    return store;
  }

  describe(`the directory store: ${label}`, () => {
    describe('accounts', () => {
      it('stores an account whole and reads it back, with a null where the platform said nothing', async () => {
        const store = make();
        const row = account({ ...GH, login: 'riley', isMeFor: 'me' });
        await store.putAccount(row);
        expect(await store.account('gh', 'g1')).toEqual(row);
        const bare = account({ ...ADO, displayName: null, email: null, emailVerified: null });
        await store.putAccount(bare);
        expect(await store.account('ado', 'a1')).toEqual(bare);
        expect(await store.account('ado', 'nobody')).toBeUndefined();
      });

      it('updates by source and user id, keeping when the account was first seen', async () => {
        const store = await seeded();
        await store.putAccount(account({ ...GH, login: 'riley-renamed', email: 'new@contoso.example', emailVerified: false, isMeFor: null, firstSeenAt: 500, lastSeenAt: 500 }));
        expect(await store.account('gh', 'g1')).toEqual(account({ ...GH, login: 'riley-renamed', email: 'new@contoso.example', emailVerified: false, isMeFor: null, firstSeenAt: 100, lastSeenAt: 500 }));
        expect((await store.accounts('me')).length).toBe(3);
      });

      it('lists an owner’s accounts, ordered by source then login, and no one else’s', async () => {
        const store = await seeded();
        await store.putAccount(account({ ownerId: 'you', sourceId: 'gh-other', platformUserId: 'x1' }));
        expect((await store.accounts('me')).map((a) => `${a.sourceId}:${a.login}`)).toEqual(['ado:rquinn', 'gh:ci-bot', 'gh:riley']);
        expect((await store.accounts('you')).map((a) => a.login)).toEqual(['x1']);
        expect(await store.accounts('nobody')).toEqual([]);
      });

      it('names one account "me" per source, and the next one replaces it; null leaves nobody', async () => {
        const store = await seeded();
        await store.setMe('me', 'gh', 'g2');
        expect((await store.account('gh', 'g1'))?.isMeFor).toBeNull();
        expect((await store.account('gh', 'g2'))?.isMeFor).toBe('me');
        await store.setMe('me', 'ado', 'a1');
        expect((await store.account('ado', 'a1'))?.isMeFor).toBe('me');
        expect((await store.account('gh', 'g2'))?.isMeFor).toBe('me');
        await store.setMe('me', 'gh', null);
        expect((await store.account('gh', 'g2'))?.isMeFor).toBeNull();
        expect((await store.account('ado', 'a1'))?.isMeFor).toBe('me');
      });

      it('refuses to name an account that does not exist as "me", and changes nothing', async () => {
        const store = await seeded();
        await expect(store.setMe('me', 'gh', 'nobody')).rejects.toThrow();
        expect((await store.account('gh', 'g1'))?.isMeFor).toBe('me');
      });

      it('hands out copies: changing a row that was read does not change the store', async () => {
        const store = await seeded();
        const row = await store.account('gh', 'g1');
        (row as PlatformAccountRow).login = 'changed';
        expect((await store.account('gh', 'g1'))?.login).toBe('riley');
      });
    });

    describe('people and links', () => {
      it('links accounts of two sources into one person, and lists the links of the owner', async () => {
        const store = await seeded();
        await store.putPerson({ id: 'p1', ownerId: 'me', displayName: 'Riley' });
        await store.link({ ownerId: 'me', personId: 'p1', ...GH, linkKind: 'email', confirmedAt: 200 });
        await store.link({ ownerId: 'me', personId: 'p1', ...ADO, linkKind: 'user', confirmedAt: 210 });
        expect(await store.links('me')).toEqual([
          { ownerId: 'me', personId: 'p1', ...ADO, linkKind: 'user', confirmedAt: 210 },
          { ownerId: 'me', personId: 'p1', ...GH, linkKind: 'email', confirmedAt: 200 },
        ]);
        expect(await store.people('me')).toEqual([{ id: 'p1', ownerId: 'me', displayName: 'Riley' }]);
        expect(await store.person('p1')).toEqual({ id: 'p1', ownerId: 'me', displayName: 'Riley' });
        expect(await store.links('you')).toEqual([]);
      });

      it('keeps an account in one person: linking it again moves it', async () => {
        const store = await seeded();
        await store.putPerson({ id: 'p1', ownerId: 'me', displayName: 'Riley' });
        await store.putPerson({ id: 'p2', ownerId: 'me', displayName: 'Riley again' });
        await store.link({ ownerId: 'me', personId: 'p1', ...GH, linkKind: 'email', confirmedAt: 200 });
        await store.link({ ownerId: 'me', personId: 'p2', ...GH, linkKind: 'user', confirmedAt: 300 });
        expect(await store.links('me')).toEqual([{ ownerId: 'me', personId: 'p2', ...GH, linkKind: 'user', confirmedAt: 300 }]);
      });

      it('unlinks one account and says whether there was a link; the account stays', async () => {
        const store = await seeded();
        await store.putPerson({ id: 'p1', ownerId: 'me', displayName: 'Riley' });
        await store.link({ ownerId: 'me', personId: 'p1', ...GH, linkKind: 'email', confirmedAt: 200 });
        expect(await store.unlink('gh', 'g1')).toBe(true);
        expect(await store.unlink('gh', 'g1')).toBe(false);
        expect(await store.links('me')).toEqual([]);
        expect(await store.account('gh', 'g1')).toBeDefined();
      });

      it('removing a person removes their links and not their accounts', async () => {
        const store = await seeded();
        await store.putPerson({ id: 'p1', ownerId: 'me', displayName: 'Riley' });
        await store.link({ ownerId: 'me', personId: 'p1', ...GH, linkKind: 'email', confirmedAt: 200 });
        expect(await store.removePerson('p1')).toBe(true);
        expect(await store.removePerson('p1')).toBe(false);
        expect(await store.links('me')).toEqual([]);
        expect(await store.person('p1')).toBeUndefined();
        expect((await store.accounts('me')).length).toBe(3);
      });

      it('refuses a link to an account or a person that does not exist', async () => {
        const store = await seeded();
        await store.putPerson({ id: 'p1', ownerId: 'me', displayName: 'Riley' });
        await expect(store.link({ ownerId: 'me', personId: 'p1', sourceId: 'gh', platformUserId: 'nobody', linkKind: 'user', confirmedAt: 1 })).rejects.toThrow();
        await expect(store.link({ ownerId: 'me', personId: 'nobody', ...GH, linkKind: 'user', confirmedAt: 1 })).rejects.toThrow();
        expect(await store.links('me')).toEqual([]);
      });
    });

    describe('refusals', () => {
      it('remembers a refused pair whichever way round it is named, once', async () => {
        const store = await seeded();
        await store.refuse({ ownerId: 'me', a: GH, b: ADO, refusedAt: 300 });
        await store.refuse({ ownerId: 'me', a: ADO, b: GH, refusedAt: 400 });
        const all = await store.refusals('me');
        expect(all).toHaveLength(1);
        expect(all[0]?.refusedAt).toBe(400);
        expect(await store.refusals('you')).toEqual([]);
      });

      it('returns both accounts of the pair, whichever order they were given in', async () => {
        const store = await seeded();
        await store.refuse({ ownerId: 'me', a: ADO, b: GH, refusedAt: 300 });
        const [r] = await store.refusals('me');
        expect([r?.a, r?.b].map((k) => `${k?.sourceId}:${k?.platformUserId}`).sort()).toEqual(['ado:a1', 'gh:g1']);
      });

      it('forgets a refusal when the user links the pair again, and says whether there was one', async () => {
        const store = await seeded();
        await store.refuse({ ownerId: 'me', a: GH, b: ADO, refusedAt: 300 });
        expect(await store.forgetRefusal(ADO, GH)).toBe(true);
        expect(await store.forgetRefusal(ADO, GH)).toBe(false);
        expect(await store.refusals('me')).toEqual([]);
      });
    });

    describe('teams', () => {
      const team = { id: 't1', ownerId: 'me', sourceId: 'gh', groupRef: 'acme/platform', name: 'Platform', kind: 'team' as const, parent: null };

      it('stores a team and keeps its id when the same group is put again with a new name', async () => {
        const store = await seeded();
        expect(await store.putTeam(team)).toEqual(team);
        const again = await store.putTeam({ ...team, id: 't-other', name: 'Platform team', parent: 'acme' });
        expect(again).toEqual({ ...team, name: 'Platform team', parent: 'acme' });
        expect(await store.teams('me')).toEqual([{ ...team, name: 'Platform team', parent: 'acme' }]);
        expect(await store.teams('you')).toEqual([]);
      });

      it('drops the teams of a source that are not in the list kept, with their members, and no one else’s', async () => {
        const store = await seeded();
        await store.putTeam(team);
        await store.putTeam({ ...team, id: 't2', groupRef: 'acme/docs', name: 'Docs' });
        await store.putTeam({ ...team, id: 't3', sourceId: 'ado', groupRef: '[P]\\Team', name: 'Team' });
        await store.setMembers('t2', [GH]);
        expect(await store.retainTeams('me', 'gh', ['acme/platform'])).toBe(1);
        expect((await store.teams('me')).map((t) => t.name)).toEqual(['Team', 'Platform']);
        expect(await store.members('t2')).toEqual([]);
        expect(await store.retainTeams('me', 'gh', ['acme/platform'])).toBe(0);
        expect(await store.retainTeams('me', 'gh', [])).toBe(1);
      });

      it('replaces the members with exactly the accounts given, and finds a person’s teams through them', async () => {
        const store = await seeded();
        await store.putTeam(team);
        await store.putTeam({ ...team, id: 't2', groupRef: 'acme/docs', name: 'Docs' });
        await store.setMembers('t1', [GH, { sourceId: 'gh', platformUserId: 'g2' }]);
        await store.setMembers('t2', [GH]);
        expect(await store.members('t1')).toEqual([GH, { sourceId: 'gh', platformUserId: 'g2' }]);
        expect((await store.teamsOf('gh', 'g1')).map((t) => t.name)).toEqual(['Docs', 'Platform']);
        await store.setMembers('t1', [{ sourceId: 'gh', platformUserId: 'g2' }]);
        expect(await store.members('t1')).toEqual([{ sourceId: 'gh', platformUserId: 'g2' }]);
        expect((await store.teamsOf('gh', 'g1')).map((t) => t.name)).toEqual(['Docs']);
        expect(await store.teamsOf('ado', 'a1')).toEqual([]);
      });

      it('refuses members that are not accounts, and members of a team that does not exist', async () => {
        const store = await seeded();
        await store.putTeam(team);
        await expect(store.setMembers('t1', [{ sourceId: 'gh', platformUserId: 'nobody' }])).rejects.toThrow();
        await expect(store.setMembers('nobody', [GH])).rejects.toThrow();
        expect(await store.members('t1')).toEqual([]);
      });
    });

    describe('repo access', () => {
      it('replaces what an account sees with exactly the repos given', async () => {
        const store = await seeded();
        await store.setRepoAccess('gh', 'g1', ['acme/api', 'acme/web'], 500);
        await store.setRepoAccess('gh', 'g1', ['acme/web', 'acme/docs'], 600);
        expect(await store.repoAccess('gh', 'g1')).toEqual([
          { sourceId: 'gh', platformUserId: 'g1', repoKey: 'acme/docs', seenAt: 600 },
          { sourceId: 'gh', platformUserId: 'g1', repoKey: 'acme/web', seenAt: 600 },
        ]);
        expect(await store.repoAccess('ado', 'a1')).toEqual([]);
      });

      it('finds the accounts that see a repo, on that source only', async () => {
        const store = await seeded();
        await store.setRepoAccess('gh', 'g1', ['acme/api'], 500);
        await store.setRepoAccess('gh', 'g2', ['acme/api', 'acme/web'], 500);
        await store.setRepoAccess('ado', 'a1', ['acme/api'], 500);
        expect(await store.accountsSeeing('gh', 'acme/api')).toEqual([GH, { sourceId: 'gh', platformUserId: 'g2' }]);
        expect(await store.accountsSeeing('gh', 'acme/web')).toEqual([{ sourceId: 'gh', platformUserId: 'g2' }]);
        expect(await store.accountsSeeing('ado', 'acme/api')).toEqual([ADO]);
        expect(await store.accountsSeeing('gh', 'acme/none')).toEqual([]);
      });

      it('refuses repo access for an account that does not exist', async () => {
        const store = await seeded();
        await expect(store.setRepoAccess('gh', 'nobody', ['acme/api'], 1)).rejects.toThrow();
      });
    });
  });
}

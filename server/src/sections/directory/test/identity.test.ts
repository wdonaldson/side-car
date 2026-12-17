import type { SourceGroupRow, SourceIdentityRow } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import type { SourceIdentityView } from '../../sync/index.js';
import { createMemoryDirectoryStore } from '../adapters/memory-directory-store.js';
import { createIdentityBuilder } from '../app/identity.js';

// F01 T027 (AC-F01-6.1): the directory builds accounts, "me" and teams from what sync recorded about each source's credential.
// Sync is faked here with its own view type; the real tables are exercised in server/test/directory-identity.test.ts.

const OWNER = 'owner-1';
const identity = (over: Partial<SourceIdentityRow> & { sourceId: string }): SourceIdentityRow => ({
  login: 'riley', platformUserId: 'U_riley', email: 'riley@contoso.example', emailVerified: true, displayName: 'Riley Quinn', kind: 'person', groupsReadable: true, scopesSeen: [], observedAt: 1_000, ...over,
});
const group = (over: Partial<SourceGroupRow> & { sourceId: string; groupRef: string }): SourceGroupRow => ({
  name: over.groupRef, kind: 'team', parent: null, members: [], observedAt: 1_000, ...over,
});
const view = (id: string, i: SourceIdentityRow, groups: SourceGroupRow[] = []): SourceIdentityView => ({ source: { id, platform: id.startsWith('ado') ? 'ado' : 'github', displayName: id }, identity: i, groups });

function rig(views: SourceIdentityView[]) {
  const store = createMemoryDirectoryStore();
  let n = 0;
  const state = { views };
  const builder = createIdentityBuilder({ store, reader: { read: () => Promise.resolve(state.views) }, ownerId: OWNER, ulid: () => `T${String(++n).padStart(4, '0')}` });
  return { store, builder, state };
}

describe('accounts and "me"', () => {
  it('records the credential’s account on each source, and marks a person’s as the owner’s own', async () => {
    const { store, builder } = rig([
      view('gh:github.com', identity({ sourceId: 'gh:github.com' })),
      view('ado:contoso', identity({ sourceId: 'ado:contoso', login: 'rquinn', platformUserId: 'a-1', email: 'Riley@contoso.example' })),
    ]);
    expect(await builder.refresh()).toMatchObject({ accounts: 2, teams: 0 });
    expect(await store.accounts(OWNER)).toEqual([
      { ownerId: OWNER, sourceId: 'ado:contoso', platformUserId: 'a-1', login: 'rquinn', displayName: 'Riley Quinn', email: 'Riley@contoso.example', emailVerified: true, kind: 'person', isMeFor: OWNER, firstSeenAt: 1_000, lastSeenAt: 1_000 },
      { ownerId: OWNER, sourceId: 'gh:github.com', platformUserId: 'U_riley', login: 'riley', displayName: 'Riley Quinn', email: 'riley@contoso.example', emailVerified: true, kind: 'person', isMeFor: OWNER, firstSeenAt: 1_000, lastSeenAt: 1_000 },
    ]);
  });

  it('records a service account as its own account and never as "me"', async () => {
    const { store, builder } = rig([view('gh:github.com', identity({ sourceId: 'gh:github.com', kind: 'service', login: 'svc-sync', platformUserId: 'U_svc', email: null }))]);
    await builder.refresh();
    expect(await store.accounts(OWNER)).toMatchObject([{ login: 'svc-sync', kind: 'service', isMeFor: null, email: null }]);
  });

  it('moves "me" when the credential changes to another account on the same source', async () => {
    const { store, builder, state } = rig([view('gh:github.com', identity({ sourceId: 'gh:github.com' }))]);
    await builder.refresh();
    state.views = [view('gh:github.com', identity({ sourceId: 'gh:github.com', login: 'riley-2', platformUserId: 'U_two', observedAt: 2_000 }))];
    await builder.refresh();
    const mine = (await store.accounts(OWNER)).filter((a) => a.isMeFor === OWNER).map((a) => a.login);
    expect(mine).toEqual(['riley-2']);
    expect((await store.accounts(OWNER)).map((a) => a.login).sort()).toEqual(['riley', 'riley-2']);
  });

  it('takes "me" away when the credential becomes a service account', async () => {
    const { store, builder, state } = rig([view('gh:github.com', identity({ sourceId: 'gh:github.com' }))]);
    await builder.refresh();
    state.views = [view('gh:github.com', identity({ sourceId: 'gh:github.com', kind: 'service', observedAt: 2_000 }))];
    await builder.refresh();
    expect((await store.accounts(OWNER))[0]).toMatchObject({ kind: 'service', isMeFor: null, firstSeenAt: 1_000, lastSeenAt: 2_000 });
  });

  it('keeps when an account was first seen, and changes nothing when asked again', async () => {
    const { store, builder } = rig([view('gh:github.com', identity({ sourceId: 'gh:github.com' }))]);
    await builder.refresh();
    const before = await store.accounts(OWNER);
    await builder.refresh();
    expect(await store.accounts(OWNER)).toEqual(before);
  });
});

describe('teams and groups', () => {
  const web = group({ sourceId: 'gh:github.com', groupRef: 'T_web', name: 'contoso/web', members: ['Riley', 'sam'] });
  const docs = group({ sourceId: 'gh:github.com', groupRef: 'T_docs', name: 'contoso/docs', parent: 'T_web', members: ['sam'] });

  it('records the teams, and puts the owner’s account in those they belong to (logins match whatever the case)', async () => {
    const { store, builder } = rig([view('gh:github.com', identity({ sourceId: 'gh:github.com' }), [web, docs])]);
    expect(await builder.refresh()).toMatchObject({ accounts: 1, teams: 2 });
    expect((await store.teams(OWNER)).map((t) => `${t.name}:${t.kind}:${t.parent}`)).toEqual(['contoso/docs:team:T_web', 'contoso/web:team:null']);
    expect((await store.teamsOf('gh:github.com', 'U_riley')).map((t) => t.name)).toEqual(['contoso/web']);
  });

  it('does not guess membership when the credential could not read the members', async () => {
    const { store, builder } = rig([view('gh:github.com', identity({ sourceId: 'gh:github.com' }), [{ ...web, members: null }])]);
    await builder.refresh();
    expect(await store.teams(OWNER)).toHaveLength(1);
    expect(await store.teamsOf('gh:github.com', 'U_riley')).toEqual([]);
  });

  it('keeps a team’s id when it is seen again, and drops a team the credential no longer belongs to', async () => {
    const { store, builder, state } = rig([view('gh:github.com', identity({ sourceId: 'gh:github.com' }), [web, docs])]);
    await builder.refresh();
    const ids = Object.fromEntries((await store.teams(OWNER)).map((t) => [t.name, t.id]));
    state.views = [view('gh:github.com', identity({ sourceId: 'gh:github.com' }), [{ ...web, name: 'contoso/web-team' }])];
    expect(await builder.refresh()).toMatchObject({ teams: 1, removed: 1 });
    expect(await store.teams(OWNER)).toMatchObject([{ id: ids['contoso/web'], name: 'contoso/web-team' }]);
  });

  it('removes the membership when the owner leaves a team', async () => {
    const { store, builder, state } = rig([view('gh:github.com', identity({ sourceId: 'gh:github.com' }), [web])]);
    await builder.refresh();
    state.views = [view('gh:github.com', identity({ sourceId: 'gh:github.com' }), [{ ...web, members: ['sam'] }])];
    await builder.refresh();
    expect(await store.teamsOf('gh:github.com', 'U_riley')).toEqual([]);
  });
});

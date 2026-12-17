import type { ConnectorReads, IdentityDto, SourceIdentityStore, SourceRef, SourceRow, TeamDto } from '@prdash/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSqliteSourceIdentityStore, createSqliteSourceStore, openMemoryStorage, type Db } from '../../storage/index.js';
import { createIdentityCapture, GROUPS_REFRESH_MS } from '../app/identity-capture.js';

// F01 T027 (AC-F01-6.1): each cycle sync records who the credential is on the source and the groups it belongs to, in the
// sync-owned `source_identity` and `source_group` tables that `directory` reads. It never fails the cycle.

const T0 = Date.UTC(2026, 11, 16, 12);
const SRC = 'gh:github.com';
const REF: SourceRef = { sourceId: SRC, baseUrl: 'https://github.com', edition: 'github.com' };
const ME: IdentityDto = { platformUserId: 'U_me', login: 'riley', kind: 'person', email: 'riley@contoso.example', emailVerified: true, displayName: 'Riley Quinn', groupsReadable: true };
const WEB: TeamDto = { platformId: 'T_web', name: 'contoso/web', kind: 'team', memberLogins: ['riley', 'sam'] };
const DOCS: TeamDto = { platformId: 'T_docs', name: 'contoso/docs', kind: 'team', parent: 'T_web' };

let db: Db;
let identities: SourceIdentityStore;
let now = T0;

interface FakeReads { reads: ConnectorReads; calls: { identity: number; teams: number }; identity: IdentityDto | Error; teams: readonly TeamDto[] | Error }
function fake(identity: IdentityDto | Error, teams: readonly TeamDto[] | Error): FakeReads {
  const f: FakeReads = { reads: undefined as never, calls: { identity: 0, teams: 0 }, identity, teams };
  f.reads = {
    getIdentity: () => {
      f.calls.identity += 1;
      return f.identity instanceof Error ? Promise.reject(f.identity) : Promise.resolve(f.identity);
    },
    listTeams: async function* (scope: string) {
      f.calls.teams += 1;
      expect(scope).toBe(REF.baseUrl);
      if (f.teams instanceof Error) throw f.teams;
      yield* f.teams;
    },
  } as unknown as ConnectorReads;
  return f;
}

beforeEach(async () => {
  now = T0;
  db = openMemoryStorage();
  const row: SourceRow = { id: SRC, ownerId: 'owner-1', platform: 'github', baseUrl: REF.baseUrl, edition: 'github.com', displayName: 'github.com', addedAt: T0, lastDiscoveredAt: T0, access: 'ok' };
  await createSqliteSourceStore({ db }).put(row);
  identities = createSqliteSourceIdentityStore({ db });
});
afterEach(() => db.close());

const capture = () => createIdentityCapture({ stores: { identities }, now: () => now });

describe('recording the identity and the groups', () => {
  it('records the credential’s login, id, email and kind, and the groups with their members', async () => {
    const f = fake(ME, [WEB, DOCS]);
    const result = await capture().run(REF, f.reads);
    expect(result).toEqual({ identity: 'recorded', groups: 'recorded' });
    expect(await identities.get(SRC)).toEqual({
      sourceId: SRC, login: 'riley', platformUserId: 'U_me', email: 'riley@contoso.example', emailVerified: true, displayName: 'Riley Quinn', kind: 'person', groupsReadable: true, scopesSeen: [], observedAt: T0,
    });
    expect(await identities.groups(SRC)).toEqual([
      { sourceId: SRC, groupRef: 'T_docs', name: 'contoso/docs', kind: 'team', parent: 'T_web', members: null, observedAt: T0 },
      { sourceId: SRC, groupRef: 'T_web', name: 'contoso/web', kind: 'team', parent: null, members: ['riley', 'sam'], observedAt: T0 },
    ]);
  });

  it('records a service account as one, so the directory never takes it for the user', async () => {
    const f = fake({ platformUserId: 'U_svc', login: 'svc-sync', kind: 'service' }, []);
    await capture().run(REF, f.reads);
    expect((await identities.get(SRC))?.kind).toBe('service');
    expect((await identities.get(SRC))?.email).toBeNull();
  });

  it('records each cycle’s identity afresh: a renamed login replaces the old one', async () => {
    const c = capture();
    await c.run(REF, fake(ME, []).reads);
    now += 60_000;
    await c.run(REF, fake({ ...ME, login: 'riley-q' }, []).reads);
    expect(await identities.get(SRC)).toMatchObject({ login: 'riley-q', observedAt: T0 + 60_000 });
  });
});

describe('the groups are asked for again only now and then', () => {
  it('asks for the teams once an hour, and the identity every cycle', async () => {
    const c = capture();
    const f = fake(ME, [WEB]);
    await c.run(REF, f.reads);
    now += GROUPS_REFRESH_MS - 1;
    expect(await c.run(REF, f.reads)).toEqual({ identity: 'recorded', groups: 'kept' });
    expect(f.calls).toEqual({ identity: 2, teams: 1 });
    now += 1;
    await c.run(REF, f.reads);
    expect(f.calls).toEqual({ identity: 3, teams: 2 });
  });

  it('replaces the groups with what is listed now: a team the user left is gone', async () => {
    const c = capture();
    const f = fake(ME, [WEB, DOCS]);
    await c.run(REF, f.reads);
    f.teams = [DOCS];
    now += GROUPS_REFRESH_MS;
    await c.run(REF, f.reads);
    expect((await identities.groups(SRC)).map((g) => g.name)).toEqual(['contoso/docs']);
  });
});

describe('when the credential cannot read groups', () => {
  it('asks for none, clears what was stored, and records that groups are not readable', async () => {
    const c = capture();
    await c.run(REF, fake(ME, [WEB]).reads);
    now += GROUPS_REFRESH_MS;
    const blind = fake({ ...ME, groupsReadable: false }, [WEB]);
    expect(await c.run(REF, blind.reads)).toEqual({ identity: 'recorded', groups: 'unreadable' });
    expect(blind.calls.teams).toBe(0);
    expect(await identities.groups(SRC)).toEqual([]);
    expect((await identities.get(SRC))?.groupsReadable).toBe(false);
  });
});

describe('failures never fail the cycle, and never erase what was known', () => {
  it('keeps the earlier identity when the platform cannot be asked, and says so', async () => {
    const c = capture();
    await c.run(REF, fake(ME, [WEB]).reads);
    now += 60_000;
    expect(await c.run(REF, fake(new Error('offline'), [WEB]).reads)).toMatchObject({ identity: 'failed' });
    expect(await identities.get(SRC)).toMatchObject({ login: 'riley', observedAt: T0 });
    expect((await identities.groups(SRC)).length).toBe(1);
  });

  it('keeps the earlier groups when listing them fails, and tries again next cycle', async () => {
    const c = capture();
    const f = fake(ME, [WEB]);
    await c.run(REF, f.reads);
    now += GROUPS_REFRESH_MS;
    f.teams = new Error('503');
    expect(await c.run(REF, f.reads)).toEqual({ identity: 'recorded', groups: 'failed' });
    expect((await identities.groups(SRC)).map((g) => g.name)).toEqual(['contoso/web']);
    f.teams = [WEB, DOCS];
    now += 1;
    expect(await c.run(REF, f.reads)).toEqual({ identity: 'recorded', groups: 'recorded' });
    expect((await identities.groups(SRC)).length).toBe(2);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryDirectoryStore } from '../adapters/memory-directory-store.js';
import { createLinkingService, LinkingError, type LinkingService } from '../app/linking.js';
import type { DirectoryStore, PlatformAccountRow } from '../domain/directory.js';

// F01 T028 (AC-F01-6.2): a verified email makes two accounts one person; the user can link two they say are the same and
// unlink two that are not; an unlink is remembered; a display name never links.

const OWNER = 'owner-1';
const acct = (over: Partial<PlatformAccountRow> & { sourceId: string; platformUserId: string }): PlatformAccountRow => ({
  ownerId: OWNER, login: over.platformUserId, displayName: 'Riley Quinn', email: 'riley@contoso.example', emailVerified: true, kind: 'person', isMeFor: null, firstSeenAt: 1, lastSeenAt: 1, ...over,
});
const GH = { sourceId: 'gh', platformUserId: 'g1' };
const ADO = { sourceId: 'ado', platformUserId: 'a1' };
const GH2 = { sourceId: 'gh2', platformUserId: 'h1' };

let store: DirectoryStore;
let service: LinkingService;
let now = 1_000;

async function seed(...rows: PlatformAccountRow[]): Promise<void> {
  for (const r of rows) await store.putAccount(r);
}
beforeEach(() => {
  now = 1_000;
  let n = 0;
  store = createMemoryDirectoryStore();
  service = createLinkingService({ store, ownerId: OWNER, ulid: () => `P${String(++n).padStart(4, '0')}`, now: () => (now += 1) });
});

describe('linking by a verified email', () => {
  it('makes one person of two accounts that share a verified email, whatever the case', async () => {
    await seed(acct({ ...GH, login: 'riley' }), acct({ ...ADO, login: 'rquinn', email: 'RILEY@contoso.example ' }));
    expect(await service.autoLink()).toBe(2);
    const view = await service.view();
    expect(view.people).toEqual([{ id: 'P0001', displayName: 'Riley Quinn', accounts: [ADO, GH] }]);
    expect(view.accounts.map((a) => a.personId)).toEqual(['P0001', 'P0001']);
    expect((await store.links(OWNER)).map((l) => l.linkKind)).toEqual(['email', 'email']);
  });

  it('is idempotent: a second pass links nothing and changes nothing', async () => {
    await seed(acct(GH), acct(ADO));
    await service.autoLink();
    const before = await store.links(OWNER);
    expect(await service.autoLink()).toBe(0);
    expect(await store.links(OWNER)).toEqual(before);
    expect(await store.people(OWNER)).toHaveLength(1);
  });

  it('puts three accounts with one email into one person', async () => {
    await seed(acct(GH), acct(ADO), acct(GH2));
    await service.autoLink();
    const { people } = await service.view();
    expect(people).toHaveLength(1);
    expect(people[0]?.accounts).toHaveLength(3);
  });

  it('never links by display name, by an unverified email, or a service account', async () => {
    await seed(
      acct({ ...GH, email: 'a@contoso.example' }),
      acct({ ...ADO, email: 'b@contoso.example' }),
      acct({ ...GH2, emailVerified: false }),
      acct({ sourceId: 'svc', platformUserId: 's1', kind: 'service' }),
    );
    expect(await service.autoLink()).toBe(0);
    expect((await service.view()).people).toEqual([]);
  });
});

describe('a refusal between two accounts outlasts a third that matches both', () => {
  it('does not join A and C through B when the user said A and C are different people', async () => {
    await seed(acct(GH), acct(ADO), acct(GH2));
    await service.autoLink();
    await service.unlink(GH2.sourceId, GH2.platformUserId);
    // The user unlinked GH2 from both. A new pass finds GH2 matches both again, and must stop at the refusals.
    expect(await service.autoLink()).toBe(0);
    expect((await service.view()).people[0]?.accounts).toEqual([ADO, GH]);
  });

  it('skips a match that would put two accounts the user separated into one person, and still ends', async () => {
    // A (gh) and B (ado) are one person by the user's word; C (gh2) shares B's verified email but the user said C is not A.
    await seed(acct({ ...GH, email: 'a@contoso.example' }), acct({ ...ADO, email: 'shared@contoso.example' }), acct({ ...GH2, email: 'shared@contoso.example' }));
    await service.confirm(GH, ADO);
    await store.refuse({ ownerId: OWNER, a: GH, b: GH2, refusedAt: 5 });
    expect(await service.autoLink()).toBe(0);
    expect((await service.view()).people[0]?.accounts).toEqual([ADO, GH]);
  });
});

describe('the user links two accounts', () => {
  it('makes one person of two accounts with different emails, and marks the link as the user’s', async () => {
    await seed(acct({ ...GH, email: 'riley@contoso.example' }), acct({ ...ADO, email: 'rq@elsewhere.example' }));
    const view = await service.confirm(GH, ADO);
    expect(view.people).toHaveLength(1);
    expect((await store.links(OWNER)).map((l) => l.linkKind)).toEqual(['user', 'user']);
  });

  it('adds an account to a person that already exists', async () => {
    await seed(acct(GH), acct(ADO), acct({ ...GH2, email: 'other@contoso.example' }));
    await service.autoLink();
    const view = await service.confirm(GH, GH2);
    expect(view.people).toHaveLength(1);
    expect(view.people[0]?.accounts).toHaveLength(3);
    expect((await store.links(OWNER)).find((l) => l.sourceId === 'gh2')?.linkKind).toBe('user');
    expect((await store.links(OWNER)).find((l) => l.sourceId === 'gh')?.linkKind).toBe('email');
  });

  it('merges two people into one when the user says an account of each is the same person', async () => {
    await seed(acct(GH), acct(ADO), acct({ ...GH2, email: 'x@contoso.example' }), acct({ sourceId: 'ado2', platformUserId: 'b1', email: 'x@contoso.example' }));
    await service.autoLink();
    expect((await service.view()).people).toHaveLength(2);
    const view = await service.confirm(GH, GH2);
    expect(view.people).toHaveLength(1);
    expect(view.people[0]?.accounts).toHaveLength(4);
    expect(await store.people(OWNER)).toHaveLength(1);
  });

  it('is a no-op for two accounts that are already one person', async () => {
    await seed(acct(GH), acct(ADO));
    await service.autoLink();
    const before = await store.links(OWNER);
    await service.confirm(GH, ADO);
    expect(await store.links(OWNER)).toEqual(before);
  });

  it('refuses an account with itself, a service account, and an account that is not there', async () => {
    await seed(acct(GH), acct({ ...ADO, kind: 'service' }));
    await expect(service.confirm(GH, GH)).rejects.toMatchObject({ code: 'same-account' });
    await expect(service.confirm(GH, ADO)).rejects.toMatchObject({ code: 'not-a-person' });
    await expect(service.confirm(GH, { sourceId: 'gh', platformUserId: 'nobody' })).rejects.toMatchObject({ code: 'not-found' });
    await expect(service.confirm(GH, GH)).rejects.toBeInstanceOf(LinkingError);
    expect(await store.links(OWNER)).toEqual([]);
  });
});

describe('the user unlinks an account', () => {
  it('separates the account, ends a person left with one account, and remembers the refusal', async () => {
    await seed(acct(GH), acct(ADO));
    await service.autoLink();
    const view = await service.unlink(ADO.sourceId, ADO.platformUserId);
    expect(view.people).toEqual([]);
    expect(view.accounts.map((a) => a.personId)).toEqual([null, null]);
    expect(await store.refusals(OWNER)).toHaveLength(1);
  });

  it('is not undone by the next pass over the same verified email', async () => {
    await seed(acct(GH), acct(ADO));
    await service.autoLink();
    await service.unlink(ADO.sourceId, ADO.platformUserId);
    expect(await service.autoLink()).toBe(0);
    expect((await service.view()).people).toEqual([]);
  });

  it('can be undone by the user: linking the pair again forgets the refusal', async () => {
    await seed(acct(GH), acct(ADO));
    await service.autoLink();
    await service.unlink(ADO.sourceId, ADO.platformUserId);
    await service.confirm(GH, ADO);
    expect(await store.refusals(OWNER)).toEqual([]);
    expect((await service.view()).people).toHaveLength(1);
  });

  it('leaves the others together when one of three is unlinked, and refuses it against both', async () => {
    await seed(acct(GH), acct(ADO), acct(GH2));
    await service.autoLink();
    const view = await service.unlink(GH2.sourceId, GH2.platformUserId);
    expect(view.people).toHaveLength(1);
    expect(view.people[0]?.accounts).toEqual([ADO, GH]);
    expect(await store.refusals(OWNER)).toHaveLength(2);
    expect(await service.autoLink()).toBe(0);
  });

  it('does nothing for an account that is not linked, and refuses one that is not there', async () => {
    await seed(acct(GH), acct({ ...ADO, email: 'b@contoso.example' }));
    const view = await service.unlink(GH.sourceId, GH.platformUserId);
    expect(view.people).toEqual([]);
    expect(await store.refusals(OWNER)).toEqual([]);
    await expect(service.unlink('gh', 'nobody')).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('what the view offers', () => {
  it('suggests an unverified email match for the user to confirm, and drops it once linked or unlinked', async () => {
    await seed(acct(GH), acct({ ...ADO, emailVerified: false }));
    await service.autoLink();
    let view = await service.view();
    expect(view.people).toEqual([]);
    expect(view.suggestions).toEqual([{ a: ADO, b: GH, email: 'riley@contoso.example', basis: 'email' }]);
    view = await service.confirm(GH, ADO);
    expect(view.suggestions).toEqual([]);
    await service.unlink(GH.sourceId, GH.platformUserId);
    expect((await service.view()).suggestions).toEqual([]);
  });

  it('reports each account with its owner, kind and whether it is mine', async () => {
    await seed(acct({ ...GH, login: 'riley', isMeFor: OWNER }), acct({ ...ADO, login: 'rquinn', email: null, emailVerified: null }));
    const [first] = (await service.view()).accounts;
    expect(first).toMatchObject({ sourceId: 'ado', login: 'rquinn', kind: 'person', isMe: false, personId: null, email: null });
    expect((await service.view()).accounts.find((a) => a.login === 'riley')?.isMe).toBe(true);
  });
});

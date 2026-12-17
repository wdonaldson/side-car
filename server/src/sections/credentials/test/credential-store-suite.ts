import { describe, expect, it } from 'vitest';
import type { CredentialRefRow, CredentialStatusRow, CredentialStore } from '../domain/store.js';

/**
 * The behaviour every credential store must have (F12 T003): one reference per owner, scope and purpose, a status that goes
 * with its reference, and no secret-shaped value in any column. Run it over each adapter from a `*.test.ts` file; it is not a
 * test itself.
 */
export const ref = (over: Partial<CredentialRefRow> = {}): CredentialRefRow => ({
  id: '01J0000000000000000000REF1', ownerId: 'me', name: 'Contoso token file', scopeRef: 'gh:github.com', purpose: 'api', kind: 'file',
  locator: '/home/dev/.tokens/contoso', holder: 'personal', expiresAt: null, createdAt: 100, updatedAt: 100, ...over,
});

export const status = (over: Partial<CredentialStatusRow> = {}): CredentialStatusRow => ({
  credentialRefId: '01J0000000000000000000REF1', identityLogin: 'riley', identityId: 'MDQ6VXNlcjE=', scopes: ['repo', 'read:org'], expiresAt: 1_900_000_000_000,
  permsWarning: 'group-readable', permsMode: '640', lastTestAt: 200, lastResult: 'ok', lastResultDetail: 'Signed in as riley.', gitResult: 'ok', gitRepo: 'contoso/api', ...over,
});

/** A token-shaped value built at run time from fake pieces, so the repo holds none. */
export const fakeToken = (): string => `ghp_${'a'.repeat(36)}`;

export function credentialStoreSuite(label: string, make: () => CredentialStore): void {
  describe(`the credential store: ${label}`, () => {
    describe('references', () => {
      it('stores a reference whole and reads it back, with a null where nothing was recorded', async () => {
        const store = make();
        expect(await store.put(ref())).toBe(true);
        expect(await store.get(ref().id)).toEqual(ref());
        expect(await store.put(ref({ id: '01J0000000000000000000REF2', purpose: 'git', kind: 'ssh-agent', locator: '', expiresAt: 1_900_000_000_000 }))).toBe(true);
        expect((await store.get('01J0000000000000000000REF2'))?.expiresAt).toBe(1_900_000_000_000);
        expect(await store.get('nope')).toBeUndefined();
      });

      it('lists one owner’s references by scope and then purpose, and no other owner’s', async () => {
        const store = make();
        await store.put(ref({ id: 'r3', scopeRef: 'gh:github.com/contoso', purpose: 'api' }));
        await store.put(ref({ id: 'r2', scopeRef: 'gh:github.com', purpose: 'git', kind: 'ssh-agent', locator: '' }));
        await store.put(ref({ id: 'r1', scopeRef: 'gh:github.com', purpose: 'api' }));
        await store.put(ref({ id: 'r9', ownerId: 'you' }));
        expect((await store.list('me')).map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
        expect((await store.list('you')).map((r) => r.id)).toEqual(['r9']);
        expect(await store.list('nobody')).toEqual([]);
      });

      it('finds the reference at exactly one scope and purpose, never an inherited one', async () => {
        const store = make();
        await store.put(ref({ id: 'r1', scopeRef: 'gh:github.com' }));
        expect((await store.forScope('me', 'gh:github.com', 'api'))?.id).toBe('r1');
        expect(await store.forScope('me', 'gh:github.com/contoso', 'api')).toBeUndefined();
        expect(await store.forScope('me', 'gh:github.com', 'git')).toBeUndefined();
        expect(await store.forScope('you', 'gh:github.com', 'api')).toBeUndefined();
      });

      it('allows one reference per owner, scope and purpose: a second is refused and stores nothing, a different owner, scope or purpose is not', async () => {
        const store = make();
        expect(await store.put(ref({ id: 'r1' }))).toBe(true);
        expect(await store.put(ref({ id: 'r2', name: 'second' }))).toBe(false);
        expect(await store.get('r2')).toBeUndefined();
        expect(await store.put(ref({ id: 'r3', ownerId: 'you' }))).toBe(true);
        expect(await store.put(ref({ id: 'r4', scopeRef: 'gh:github.com/contoso' }))).toBe(true);
        expect(await store.put(ref({ id: 'r5', purpose: 'git', kind: 'ssh-agent', locator: '' }))).toBe(true);
      });

      it('replaces a reference by its id and keeps when it was created', async () => {
        const store = make();
        await store.put(ref({ id: 'r1' }));
        expect(await store.put(ref({ id: 'r1', name: 'Renamed', locator: '/home/dev/.tokens/new', updatedAt: 300, createdAt: 999 }))).toBe(true);
        expect(await store.get('r1')).toEqual(ref({ id: 'r1', name: 'Renamed', locator: '/home/dev/.tokens/new', updatedAt: 300, createdAt: 100 }));
        expect(await store.list('me')).toHaveLength(1);
      });

      it('removes a reference and its status, and says whether there was one', async () => {
        const store = make();
        await store.put(ref({ id: 'r1' }));
        await store.putStatus(status({ credentialRefId: 'r1' }));
        expect(await store.remove('r1')).toBe(true);
        expect(await store.get('r1')).toBeUndefined();
        expect(await store.status('r1')).toBeUndefined();
        expect(await store.remove('r1')).toBe(false);
      });

      it('returns copies, so changing a result does not change the store', async () => {
        const store = make();
        await store.put(ref({ id: 'r1' }));
        const got = await store.get('r1');
        if (got !== undefined) got.name = 'changed';
        expect((await store.get('r1'))?.name).toBe('Contoso token file');
      });
    });

    describe('status', () => {
      it('stores a status whole, with scopes as a list, and reads it back', async () => {
        const store = make();
        await store.put(ref({ id: 'r1' }));
        await store.putStatus(status({ credentialRefId: 'r1' }));
        expect(await store.status('r1')).toEqual(status({ credentialRefId: 'r1' }));
      });

      it('keeps a null where the platform said nothing, and the empty list apart from "not reported"', async () => {
        const store = make();
        await store.put(ref({ id: 'r1' }));
        const bare = status({ credentialRefId: 'r1', identityLogin: null, identityId: null, scopes: null, expiresAt: null, permsWarning: null, permsMode: null, lastTestAt: null, lastResult: null, lastResultDetail: null, gitResult: null, gitRepo: null });
        await store.putStatus(bare);
        expect(await store.status('r1')).toEqual(bare);
        await store.putStatus({ ...bare, scopes: [] });
        expect((await store.status('r1'))?.scopes).toEqual([]);
      });

      it('replaces the status of a reference, one per reference', async () => {
        const store = make();
        await store.put(ref({ id: 'r1' }));
        await store.putStatus(status({ credentialRefId: 'r1', lastResult: 'ok' }));
        await store.putStatus(status({ credentialRefId: 'r1', lastResult: 'rejected', lastResultDetail: 'The platform did not accept it.' }));
        expect((await store.status('r1'))?.lastResult).toBe('rejected');
        expect(await store.statuses('me')).toHaveLength(1);
      });

      it('needs the reference to exist', async () => {
        await expect(make().putStatus(status({ credentialRefId: 'missing' }))).rejects.toThrow();
      });

      it('lists the owner’s statuses in the order of their references', async () => {
        const store = make();
        await store.put(ref({ id: 'r2', scopeRef: 'gh:github.com/contoso' }));
        await store.put(ref({ id: 'r1', scopeRef: 'gh:github.com' }));
        await store.put(ref({ id: 'r9', ownerId: 'you' }));
        for (const id of ['r2', 'r1', 'r9']) await store.putStatus(status({ credentialRefId: id }));
        expect((await store.statuses('me')).map((s) => s.credentialRefId)).toEqual(['r1', 'r2']);
      });
    });

    describe('no secret in any column', () => {
      const REF_TEXT = ['id', 'ownerId', 'name', 'scopeRef', 'locator'] as const;
      const STATUS_TEXT = ['identityLogin', 'identityId', 'permsMode', 'lastResultDetail', 'gitRepo'] as const;

      it.each(REF_TEXT)('refuses a token-shaped value in the reference’s %s, and stores nothing', async (field) => {
        const store = make();
        const token = fakeToken();
        await expect(store.put(ref({ [field]: token }))).rejects.toThrow(/looks like a secret/);
        await expect(store.put(ref({ [field]: token }))).rejects.not.toThrow(token);
        expect(await store.list('me')).toEqual([]);
        expect(await store.list(token)).toEqual([]);
      });

      it.each(STATUS_TEXT)('refuses a token-shaped value in the status’s %s', async (field) => {
        const store = make();
        await store.put(ref({ id: 'r1' }));
        const error = await store.putStatus(status({ credentialRefId: 'r1', [field]: fakeToken() })).then(() => undefined, (e: unknown) => e as Error);
        expect(error?.message).toMatch(new RegExp(`credential_status\\.${field}`));
        expect(error?.message).not.toContain(fakeToken());
        expect(await store.status('r1')).toBeUndefined();
      });

      it('refuses a token-shaped scope name and a private key block', async () => {
        const store = make();
        await store.put(ref({ id: 'r1' }));
        await expect(store.putStatus(status({ credentialRefId: 'r1', scopes: ['repo', fakeToken()] }))).rejects.toThrow(/credential_status\.scopes/);
        await expect(store.put(ref({ id: 'r2', scopeRef: 'x', locator: '-----BEGIN OPENSSH PRIVATE KEY-----\nabc' }))).rejects.toThrow(/credential_ref\.locator/);
      });
    });
  });
}

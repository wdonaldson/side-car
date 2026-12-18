import { describe, expect, it } from 'vitest';
import { createMemoryDirectoryStore } from '../adapters/memory-directory-store.js';
import { createPersonOf } from '../app/person-of.js';
import { createLinkingService } from '../app/linking.js';

// F04 T022 (AC-F04-1.2): the person an account is linked to, for the accountable human of an agent PR.

const OWNER = 'owner-1';
const row = (sourceId: string, platformUserId: string, email: string) =>
  ({ ownerId: OWNER, sourceId, platformUserId, login: platformUserId, displayName: 'Riley Quinn', email, emailVerified: true, kind: 'person' as const, isMeFor: null, firstSeenAt: 1, lastSeenAt: 1 });

describe('the person an account is linked to', () => {
  it('is the person of a linked account on either platform, and nothing for an account with no link', async () => {
    const store = createMemoryDirectoryStore();
    await store.putAccount(row('gh:github.com', 'g1', 'riley@contoso.example'));
    await store.putAccount(row('ado:dev.azure.com/contoso', 'a1', 'riley@contoso.example'));
    await store.putAccount(row('gh:github.com', 'g2', 'other@contoso.example'));
    let n = 0;
    await createLinkingService({ store, ownerId: OWNER, ulid: () => `P${String(++n).padStart(4, '0')}`, now: () => 5 }).autoLink();
    const personOf = createPersonOf({ store, ownerId: OWNER });
    const gh = await personOf('gh:github.com', { platformUserId: 'g1' });
    expect(gh).toBeDefined();
    expect(await personOf('ado:dev.azure.com/contoso', { platformUserId: 'a1' })).toBe(gh);
    expect(await personOf('gh:github.com', { platformUserId: 'g2' })).toBeUndefined();
    expect(await personOf('gh:github.com', { platformUserId: 'nobody' })).toBeUndefined();
  });

  it('does not answer for another source that has the same user id', async () => {
    const store = createMemoryDirectoryStore();
    await store.putAccount(row('gh:github.com', 'x1', 'a@contoso.example'));
    await store.putAccount(row('gh:ghe.contoso.example', 'x1', 'a@contoso.example'));
    await createLinkingService({ store, ownerId: OWNER, ulid: () => 'P1', now: () => 5 }).autoLink();
    const personOf = createPersonOf({ store, ownerId: OWNER });
    expect(await personOf('ado:dev.azure.com/contoso', { platformUserId: 'x1' })).toBeUndefined();
  });
});

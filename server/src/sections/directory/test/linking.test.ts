import { describe, expect, it } from 'vitest';
import type { LinkRefusalRow, PersonAccountRow, PlatformAccountRow } from '../domain/directory.js';
import { candidateLinks, canLink, emailKey, looseEmailKey, suggestLinks } from '../domain/linking.js';

// The link rules of AC-F01-6.2, written before the code: one verified email is one person; a person's say-so links
// anything that is a person; an unlink is remembered; a display name never links.
const acct = (over: Partial<PlatformAccountRow> & { sourceId: string; platformUserId: string }): PlatformAccountRow => ({
  ownerId: 'me', login: over.platformUserId, displayName: null, email: null, emailVerified: null, kind: 'person', isMeFor: null, firstSeenAt: 1, lastSeenAt: 1, ...over,
});
const gh = acct({ sourceId: 'gh', platformUserId: 'g1', login: 'riley', displayName: 'Riley Quinn', email: 'riley@contoso.example', emailVerified: true });
const ado = acct({ sourceId: 'ado', platformUserId: 'a1', login: 'rquinn', displayName: 'Riley Quinn', email: 'Riley@Contoso.example ', emailVerified: true });

describe('emailKey', () => {
  it('is the lower-cased, trimmed email of a person whose email the platform verified', () => {
    expect(emailKey(ado)).toBe('riley@contoso.example');
  });
  it('is null when the email is unverified, unknown, empty, or the account is not a person', () => {
    expect(emailKey({ ...gh, emailVerified: false })).toBeNull();
    expect(emailKey({ ...gh, emailVerified: null })).toBeNull();
    expect(emailKey({ ...gh, email: null })).toBeNull();
    expect(emailKey({ ...gh, email: '  ' })).toBeNull();
    expect(emailKey({ ...gh, kind: 'service' })).toBeNull();
    expect(emailKey({ ...gh, kind: 'bot' })).toBeNull();
  });
});

describe('suggestLinks', () => {
  it('suggests two accounts on different sources that share a verified email, whatever the case', () => {
    expect(suggestLinks([gh, ado], [], [])).toEqual([{ a: { sourceId: 'ado', platformUserId: 'a1' }, b: { sourceId: 'gh', platformUserId: 'g1' }, email: 'riley@contoso.example' }]);
  });
  it('never suggests from a display name alone', () => {
    const other = { ...ado, email: 'someone.else@contoso.example' };
    expect(suggestLinks([gh, other], [], [])).toEqual([]);
    expect(suggestLinks([{ ...gh, email: null, emailVerified: null }, { ...ado, email: null, emailVerified: null }], [], [])).toEqual([]);
  });
  it('does not suggest an unverified email, or a service or bot account', () => {
    expect(suggestLinks([gh, { ...ado, emailVerified: false }], [], [])).toEqual([]);
    expect(suggestLinks([gh, { ...ado, kind: 'service' }], [], [])).toEqual([]);
    expect(suggestLinks([gh, { ...ado, kind: 'bot' }], [], [])).toEqual([]);
  });
  it('does not suggest two accounts on one source', () => {
    expect(suggestLinks([gh, { ...gh, platformUserId: 'g2', login: 'riley2' }], [], [])).toEqual([]);
  });
  it('does not suggest accounts that are already one person', () => {
    const links: PersonAccountRow[] = [
      { ownerId: 'me', personId: 'p1', sourceId: 'gh', platformUserId: 'g1', linkKind: 'user', confirmedAt: 2 },
      { ownerId: 'me', personId: 'p1', sourceId: 'ado', platformUserId: 'a1', linkKind: 'user', confirmedAt: 2 },
    ];
    expect(suggestLinks([gh, ado], links, [])).toEqual([]);
  });
  it('does not suggest a pair the user unlinked, in either order', () => {
    const refusal: LinkRefusalRow = { ownerId: 'me', a: { sourceId: 'ado', platformUserId: 'a1' }, b: { sourceId: 'gh', platformUserId: 'g1' }, refusedAt: 3 };
    expect(suggestLinks([gh, ado], [], [refusal])).toEqual([]);
    expect(suggestLinks([ado, gh], [], [{ ...refusal, a: refusal.b, b: refusal.a }])).toEqual([]);
  });
  it('suggests each pair across three sources, in a stable order', () => {
    const third = acct({ sourceId: 'gh2', platformUserId: 'h1', email: 'riley@contoso.example', emailVerified: true });
    const pairs = suggestLinks([gh, ado, third], [], []).map((s) => `${s.a.sourceId}+${s.b.sourceId}`);
    expect(pairs).toEqual(['ado+gh', 'ado+gh2', 'gh+gh2']);
    expect(suggestLinks([third, ado, gh], [], []).map((s) => `${s.a.sourceId}+${s.b.sourceId}`)).toEqual(pairs);
  });
});

describe('candidateLinks (the user is asked)', () => {
  const unverified = { ...ado, emailVerified: false };
  it('asks about two accounts with one email when the platform vouches for at most one', () => {
    expect(candidateLinks([gh, unverified], [], [])).toEqual([{ a: { sourceId: 'ado', platformUserId: 'a1' }, b: { sourceId: 'gh', platformUserId: 'g1' }, email: 'riley@contoso.example' }]);
    expect(candidateLinks([{ ...gh, emailVerified: null }, unverified], [], [])).toHaveLength(1);
  });
  it('leaves out what suggestLinks already links: both verified', () => {
    expect(candidateLinks([gh, ado], [], [])).toEqual([]);
  });
  it('leaves out different emails, a display name alone, other kinds, one source, linked pairs and refused pairs', () => {
    expect(candidateLinks([gh, { ...unverified, email: 'other@contoso.example' }], [], [])).toEqual([]);
    expect(candidateLinks([{ ...gh, email: null }, { ...unverified, email: null }], [], [])).toEqual([]);
    expect(candidateLinks([gh, { ...unverified, kind: 'service' }], [], [])).toEqual([]);
    expect(candidateLinks([gh, { ...unverified, sourceId: 'gh' , platformUserId: 'g9' }], [], [])).toEqual([]);
    const links: PersonAccountRow[] = [
      { ownerId: 'me', personId: 'p1', sourceId: 'gh', platformUserId: 'g1', linkKind: 'user', confirmedAt: 2 },
      { ownerId: 'me', personId: 'p1', sourceId: 'ado', platformUserId: 'a1', linkKind: 'user', confirmedAt: 2 },
    ];
    expect(candidateLinks([gh, unverified], links, [])).toEqual([]);
    expect(candidateLinks([gh, unverified], [], [{ ownerId: 'me', a: { sourceId: 'gh', platformUserId: 'g1' }, b: { sourceId: 'ado', platformUserId: 'a1' }, refusedAt: 3 }])).toEqual([]);
  });
});

describe('looseEmailKey', () => {
  it('is the email of a person whether or not it is verified', () => {
    const unverifiedAdo = { ...ado, emailVerified: false };
    expect(looseEmailKey(unverifiedAdo)).toBe('riley@contoso.example');
    expect(looseEmailKey({ ...gh, kind: 'bot' })).toBeNull();
    expect(looseEmailKey({ ...gh, email: null })).toBeNull();
  });
});

describe('canLink (the user says two accounts are one person)', () => {
  it('allows two person accounts even when their emails differ', () => {
    expect(canLink(gh, { ...ado, email: 'rq@other.example' })).toEqual({ ok: true });
  });
  it('refuses an account with itself', () => {
    expect(canLink(gh, gh)).toEqual({ ok: false, reason: 'same-account' });
  });
  it('refuses a service or bot account: it is never a person, and never "me"', () => {
    expect(canLink(gh, { ...ado, kind: 'service' })).toEqual({ ok: false, reason: 'not-a-person' });
    expect(canLink({ ...gh, kind: 'bot' }, ado)).toEqual({ ok: false, reason: 'not-a-person' });
  });
  it('looks at the two accounts only: a pair that was unlinked before can be linked again', () => {
    // A refusal is the app's memory, not the user's: asking again is always allowed, so canLink does not look at one.
    expect(canLink(gh, ado)).toEqual({ ok: true });
  });
});

import type { AccountKey, LinkRefusalRow, PersonAccountRow, PlatformAccountRow } from './directory.js';

// The link rules (AC-F01-6.2, plan D6), pure. Two accounts are one person when the platform's verified email matches or
// when the user says so. The display name never links: two people are called "Alex Kim". An unlink is remembered, so the
// same email match is not made again behind the user's back. A service or bot account is never a person.

/** The email that may link this account: lower-cased and trimmed, and only when the platform verified it on a person's account. */
export function emailKey(account: Pick<PlatformAccountRow, 'email' | 'emailVerified' | 'kind'>): string | null {
  if (account.kind !== 'person' || account.emailVerified !== true || account.email === null) return null;
  const key = account.email.trim().toLowerCase();
  return key === '' ? null : key;
}

const keyOf = (a: AccountKey): string => `${a.sourceId}\u0000${a.platformUserId}`;
/** Code-unit order: the same on every machine, unlike a locale's. */
const byCode = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
/** The same pair gets the same key whichever way round it is named. */
const pairKey = (a: AccountKey, b: AccountKey): string => [keyOf(a), keyOf(b)].sort(byCode).join('\u0001');

export interface LinkSuggestion {
  a: AccountKey;
  b: AccountKey;
  /** The email both accounts carry, lower-cased. */
  email: string;
}

/** The email an account carries whether or not the platform vouches for it: lower-cased and trimmed, for a person's account only. */
export function looseEmailKey(account: Pick<PlatformAccountRow, 'email' | 'kind'>): string | null {
  if (account.kind !== 'person' || account.email === null) return null;
  const key = account.email.trim().toLowerCase();
  return key === '' ? null : key;
}

function pairsBy(
  accounts: readonly PlatformAccountRow[],
  links: readonly PersonAccountRow[],
  refusals: readonly LinkRefusalRow[],
  emailOf: (a: PlatformAccountRow) => string | null,
  keep: (a: PlatformAccountRow, b: PlatformAccountRow) => boolean,
): LinkSuggestion[] {
  const personOf = new Map(links.map((l) => [keyOf(l), l.personId]));
  const refused = new Set(refusals.map((r) => pairKey(r.a, r.b)));
  const byEmail = new Map<string, PlatformAccountRow[]>();
  for (const account of accounts) {
    const key = emailOf(account);
    if (key !== null) byEmail.set(key, [...(byEmail.get(key) ?? []), account]);
  }
  const out: LinkSuggestion[] = [];
  for (const [email, group] of byEmail) {
    const sorted = [...group].sort((x, y) => byCode(keyOf(x), keyOf(y)));
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const a = sorted[i] as PlatformAccountRow;
        const b = sorted[j] as PlatformAccountRow;
        if (a.sourceId === b.sourceId || !keep(a, b)) continue;
        const pa = personOf.get(keyOf(a));
        if (pa !== undefined && pa === personOf.get(keyOf(b))) continue;
        if (refused.has(pairKey(a, b))) continue;
        out.push({ a: { sourceId: a.sourceId, platformUserId: a.platformUserId }, b: { sourceId: b.sourceId, platformUserId: b.platformUserId }, email });
      }
    }
  }
  return out.sort((x, y) => byCode(pairKey(x.a, x.b), pairKey(y.a, y.b)));
}

/**
 * The pairs of accounts that are one person without asking: a verified email in common, on two different sources. It leaves
 * out accounts that are already one person and pairs the user unlinked. Ordered by source then user id, so the list is stable.
 */
export function suggestLinks(accounts: readonly PlatformAccountRow[], links: readonly PersonAccountRow[], refusals: readonly LinkRefusalRow[]): LinkSuggestion[] {
  return pairsBy(accounts, links, refusals, emailKey, () => true);
}

/**
 * The pairs the user is asked about: the same email, but the platform vouches for at most one of the two. Not linked until the
 * user says so, because anyone can type someone else's address into a profile.
 */
export function candidateLinks(accounts: readonly PlatformAccountRow[], links: readonly PersonAccountRow[], refusals: readonly LinkRefusalRow[]): LinkSuggestion[] {
  return pairsBy(accounts, links, refusals, looseEmailKey, (a, b) => !(a.emailVerified === true && b.emailVerified === true));
}

export type CanLink = { ok: true } | { ok: false; reason: 'same-account' | 'not-a-person' };

/**
 * Whether the user may say these two accounts are one person. Their word outranks a differing email and an earlier
 * refusal, but not the account's kind: a service or bot account is never a person (and never "me").
 */
export function canLink(a: PlatformAccountRow, b: PlatformAccountRow): CanLink {
  if (keyOf(a) === keyOf(b)) return { ok: false, reason: 'same-account' };
  if (a.kind !== 'person' || b.kind !== 'person') return { ok: false, reason: 'not-a-person' };
  return { ok: true };
}

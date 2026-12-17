import type { AccountKey, DirectoryStore, PersonAccountRow, PlatformAccountRow } from '../domain/directory.js';
import { candidateLinks, canLink, suggestLinks, type LinkSuggestion } from '../domain/linking.js';

export type LinkingErrorCode = 'not-found' | 'same-account' | 'not-a-person';

/** A refused request, with a code the API turns into an answer and words the user can read. */
export class LinkingError extends Error {
  constructor(readonly code: LinkingErrorCode, message: string) {
    super(message);
    this.name = 'LinkingError';
  }
}

export interface DirectoryAccountView extends PlatformAccountRow {
  /** True when this is the owner's own account on its source. */
  isMe: boolean;
  /** The person this account belongs to, or null when it is on its own. */
  personId: string | null;
}

export interface DirectoryPersonView {
  id: string;
  displayName: string;
  accounts: AccountKey[];
}

export interface DirectorySuggestion extends LinkSuggestion {
  /** `verified-email`: the platform vouches for both, and the next pass links them. `email`: the user is asked. */
  basis: 'verified-email' | 'email';
}

export interface DirectoryView {
  accounts: DirectoryAccountView[];
  people: DirectoryPersonView[];
  suggestions: DirectorySuggestion[];
}

export interface LinkingDeps {
  store: DirectoryStore;
  ownerId: string;
  ulid: () => string;
  now: () => number;
}

export interface LinkingService {
  /** Links the accounts that share a verified email (never by display name). Returns how many accounts it linked. Idempotent. */
  autoLink(): Promise<number>;
  /** The user says these two accounts are one person. Merges people when each already has one. */
  confirm(a: AccountKey, b: AccountKey): Promise<DirectoryView>;
  /** The user says this account is not that person: it leaves the person, and the pair is remembered so it is not linked again. */
  unlink(sourceId: string, platformUserId: string): Promise<DirectoryView>;
  view(): Promise<DirectoryView>;
}

const keyOf = (a: AccountKey): string => `${a.sourceId}\u0000${a.platformUserId}`;
const byKey = (x: AccountKey, y: AccountKey): number => (keyOf(x) < keyOf(y) ? -1 : keyOf(x) > keyOf(y) ? 1 : 0);
const plain = (a: AccountKey): AccountKey => ({ sourceId: a.sourceId, platformUserId: a.platformUserId });

/**
 * Who is one person (F01 T028, AC-F01-6.2). A verified email links two accounts by itself; the user's say-so links any two
 * person accounts; an unlink is remembered so the same match is not made again; nothing links by display name. A person
 * is two or more accounts: when an unlink leaves one account alone, the person ends.
 */
export function createLinkingService(deps: LinkingDeps): LinkingService {
  const { store, ownerId } = deps;

  async function load() {
    const [accounts, links, refusals, people] = await Promise.all([store.accounts(ownerId), store.links(ownerId), store.refusals(ownerId), store.people(ownerId)]);
    return { accounts, links, refusals, people };
  }

  const find = (accounts: readonly PlatformAccountRow[], k: AccountKey): PlatformAccountRow => {
    const a = accounts.find((x) => keyOf(x) === keyOf(k));
    if (a === undefined) throw new LinkingError('not-found', 'That account is not known. Sync the source and try again.');
    return a;
  };

  /** Puts the account into the person, as an email link or a user link. */
  async function join(personId: string, account: AccountKey, linkKind: 'email' | 'user'): Promise<void> {
    await store.link({ ownerId, personId, sourceId: account.sourceId, platformUserId: account.platformUserId, linkKind, confirmedAt: deps.now() });
  }

  async function newPerson(first: PlatformAccountRow): Promise<string> {
    const id = deps.ulid();
    await store.putPerson({ id, ownerId, displayName: first.displayName ?? first.login });
    return id;
  }

  /** Moves every account of `from` into `into`, keeping each link's kind, and ends `from`. */
  async function merge(into: string, from: string, links: readonly PersonAccountRow[]): Promise<void> {
    for (const l of links.filter((x) => x.personId === from)) await store.link({ ...l, personId: into });
    await store.removePerson(from);
  }

  async function view(): Promise<DirectoryView> {
    const { accounts, links, refusals, people } = await load();
    const personOf = new Map(links.map((l) => [keyOf(l), l.personId]));
    const members = new Map<string, AccountKey[]>();
    for (const l of links) members.set(l.personId, [...(members.get(l.personId) ?? []), plain(l)]);
    return {
      accounts: accounts.map((a) => ({ ...a, isMe: a.isMeFor === ownerId, personId: personOf.get(keyOf(a)) ?? null })),
      people: people.filter((p) => members.has(p.id)).map((p) => ({ id: p.id, displayName: p.displayName, accounts: [...(members.get(p.id) ?? [])].sort(byKey) })),
      suggestions: [
        ...suggestLinks(accounts, links, refusals).map((s): DirectorySuggestion => ({ ...s, basis: 'verified-email' })),
        ...candidateLinks(accounts, links, refusals).map((s): DirectorySuggestion => ({ ...s, basis: 'email' })),
      ],
    };
  }

  return {
    async autoLink() {
      let linked = 0;
      const skipped = new Set<string>();
      // One suggestion at a time, reading afresh: an earlier one may have put an account into a person.
      for (;;) {
        const { accounts, links, refusals } = await load();
        const next = suggestLinks(accounts, links, refusals).find((s) => !skipped.has(`${keyOf(s.a)}|${keyOf(s.b)}`));
        if (next === undefined) return linked;
        const a = find(accounts, next.a);
        const b = find(accounts, next.b);
        const pa = links.find((l) => keyOf(l) === keyOf(a))?.personId;
        const pb = links.find((l) => keyOf(l) === keyOf(b))?.personId;
        // Joining two people joins everyone in them: if the user ever said two of those accounts are not the same person, leave the pair.
        const side = (p: string | undefined, x: AccountKey): AccountKey[] => (p === undefined ? [plain(x)] : links.filter((l) => l.personId === p).map(plain));
        const left = side(pa, a);
        const right = side(pb, b);
        if (refusals.some((r) => (left.some((k) => keyOf(k) === keyOf(r.a)) && right.some((k) => keyOf(k) === keyOf(r.b))) || (left.some((k) => keyOf(k) === keyOf(r.b)) && right.some((k) => keyOf(k) === keyOf(r.a))))) {
          skipped.add(`${keyOf(next.a)}|${keyOf(next.b)}`);
          continue;
        }
        if (pa === undefined && pb === undefined) {
          const id = await newPerson(a);
          await join(id, a, 'email');
          await join(id, b, 'email');
          linked += 2;
        } else if (pa !== undefined && pb === undefined) {
          await join(pa, b, 'email');
          linked += 1;
        } else if (pa === undefined && pb !== undefined) {
          await join(pb, a, 'email');
          linked += 1;
        } else if (pa !== undefined && pb !== undefined) {
          await merge(pa, pb, links);
          linked += 1;
        }
      }
    },

    async confirm(a, b) {
      const { accounts, links, refusals } = await load();
      const x = find(accounts, a);
      const y = find(accounts, b);
      const verdict = canLink(x, y);
      if (!verdict.ok) {
        throw new LinkingError(verdict.reason, verdict.reason === 'same-account' ? 'An account cannot be linked to itself.' : 'Only accounts of a person can be linked: a service or bot account is never one.');
      }
      const px = links.find((l) => keyOf(l) === keyOf(x))?.personId;
      const py = links.find((l) => keyOf(l) === keyOf(y))?.personId;
      if (px !== undefined && px === py) return view();
      if (px === undefined && py === undefined) {
        const id = await newPerson(x);
        await join(id, x, 'user');
        await join(id, y, 'user');
      } else if (px !== undefined && py === undefined) await join(px, y, 'user');
      else if (px === undefined && py !== undefined) await join(py, x, 'user');
      else if (px !== undefined && py !== undefined) await merge(px, py, links);
      // The user has now said these are one person: any earlier "no" between their accounts no longer stands.
      const after = await store.links(ownerId);
      const group = after.filter((l) => l.personId === after.find((m) => keyOf(m) === keyOf(x))?.personId).map(plain);
      for (const r of refusals) if (group.some((g) => keyOf(g) === keyOf(r.a)) && group.some((g) => keyOf(g) === keyOf(r.b))) await store.forgetRefusal(r.a, r.b);
      return view();
    },

    async unlink(sourceId, platformUserId) {
      const { accounts, links } = await load();
      const account = find(accounts, { sourceId, platformUserId });
      const mine = links.find((l) => keyOf(l) === keyOf(account));
      if (mine === undefined) return view();
      const others = links.filter((l) => l.personId === mine.personId && keyOf(l) !== keyOf(account));
      for (const o of others) await store.refuse({ ownerId, a: plain(account), b: plain(o), refusedAt: deps.now() });
      await store.unlink(sourceId, platformUserId);
      if (others.length <= 1) await store.removePerson(mine.personId);
      return view();
    },

    view,
  };
}

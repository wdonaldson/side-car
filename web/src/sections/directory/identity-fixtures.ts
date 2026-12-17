// A small fictional directory for the tests and stories of the identity panel (Contoso and Acme only).
import { ApiError, type ApiClient, type DirectoryAccount, type DirectoryResponse, type DirectorySource } from '@prdash/shared';
import type { IdentityApi } from './IdentityPanel.js';

const GROUP_NOTES = [
  { feature: 'team-review-requests', title: 'Review requests to your teams', effect: 'A review requested from a team you belong to is not recognised as yours, so it does not show as waiting on you.', fix: 'Add the read:org scope to the token (a classic token), or use a token that can read your organisation’s teams.' },
  { feature: 'codeowners-teams', title: 'Code owner rules that name a team', effect: 'Rules that name a team do not match you, so those files are not counted as yours to review.', fix: 'Add the read:org scope to the token (a classic token), or use a token that can read your organisation’s teams.' },
  { feature: 'load-by-team', title: 'Review load by team', effect: 'The load of each team is blank, because the members of a team cannot be listed.', fix: 'Add the read:org scope to the token (a classic token), or use a token that can read your organisation’s teams.' },
] as const satisfies DirectorySource['degraded'];

export const GH_SOURCE: DirectorySource = { id: 'gh:github.com', name: 'github.com', groupsReadable: true, degraded: [] };
export const ADO_SOURCE: DirectorySource = { id: 'ado:dev.azure.com/contoso', name: 'contoso', groupsReadable: true, degraded: [] };
export const GH_LIMITED: DirectorySource = { ...GH_SOURCE, groupsReadable: false, degraded: [...GROUP_NOTES] };

export const GH_PRIYA: DirectoryAccount = {
  sourceId: GH_SOURCE.id, sourceName: 'github.com', platformUserId: 'U_priya', login: 'priya-raman', displayName: 'Priya Raman', email: 'priya.raman@contoso.example', emailVerified: true, kind: 'person', isMe: true, personId: null,
};
export const ADO_PRIYA: DirectoryAccount = {
  sourceId: ADO_SOURCE.id, sourceName: 'contoso', platformUserId: 'A_priya', login: 'priya.raman@contoso.example', displayName: 'P. Raman', email: 'priya.raman@contoso.example', emailVerified: true, kind: 'person', isMe: true, personId: null,
};
export const GH_JUN: DirectoryAccount = {
  sourceId: GH_SOURCE.id, sourceName: 'github.com', platformUserId: 'U_jun', login: 'jun-takeda', displayName: 'Jun Takeda', email: 'jun@acme.example', emailVerified: false, kind: 'person', isMe: false, personId: null,
};
export const ADO_JUN: DirectoryAccount = {
  sourceId: ADO_SOURCE.id, sourceName: 'contoso', platformUserId: 'A_jun', login: 'jun.takeda@contoso.example', kind: 'person', isMe: false, personId: null,
};

const key = (a: DirectoryAccount) => ({ sourceId: a.sourceId, platformUserId: a.platformUserId });

/** Priya on both sources, linked: the common case once the verified email matched. */
export const LINKED: DirectoryResponse = {
  sources: [GH_SOURCE, ADO_SOURCE],
  accounts: [{ ...GH_PRIYA, personId: 'P1' }, { ...ADO_PRIYA, personId: 'P1' }],
  people: [{ id: 'P1', displayName: 'Priya Raman', accounts: [key(GH_PRIYA), key(ADO_PRIYA)] }],
  suggestions: [],
};

/** Two accounts that look like one person, not linked until the user says so. */
export const SUGGESTED: DirectoryResponse = {
  sources: [GH_SOURCE, ADO_SOURCE],
  accounts: [GH_PRIYA, ADO_PRIYA, GH_JUN, { ...ADO_JUN, email: 'jun@acme.example', emailVerified: false }],
  people: [],
  suggestions: [{ a: key(GH_JUN), b: key(ADO_JUN), email: 'jun@acme.example', basis: 'email' }],
};

export const APART: DirectoryResponse = { sources: [GH_SOURCE, ADO_SOURCE], accounts: [GH_PRIYA, ADO_PRIYA], people: [], suggestions: [] };
export const LIMITED: DirectoryResponse = { ...LINKED, sources: [GH_LIMITED, ADO_SOURCE] };
export const NONE: DirectoryResponse = { sources: [], accounts: [], people: [], suggestions: [] };

export interface FakeIdentityOptions {
  directory?: DirectoryResponse;
  failRead?: boolean;
  /** What the next link or unlink answers instead of succeeding. */
  failWrite?: ApiError;
}

type Calls = { linked: unknown[]; unlinked: unknown[] };

/** An in-memory stand-in for the three directory routes. Link and unlink change the answer the way the service does. */
export function fakeIdentityApi(opts: FakeIdentityOptions = {}): IdentityApi & ApiClient & Calls {
  let state = structuredClone(opts.directory ?? LINKED);
  let failRead = opts.failRead === true;
  const calls: Calls = { linked: [], unlinked: [] };
  const same = (a: { sourceId: string; platformUserId: string }, b: { sourceId: string; platformUserId: string }) => a.sourceId === b.sourceId && a.platformUserId === b.platformUserId;
  const rebuild = (accounts: DirectoryAccount[], groups: Map<string, string>): DirectoryResponse => {
    const people = [...new Set(groups.values())].map((id) => ({ id, displayName: accounts.find((a) => groups.get(`${a.sourceId}|${a.platformUserId}`) === id)?.displayName ?? id, accounts: accounts.filter((a) => groups.get(`${a.sourceId}|${a.platformUserId}`) === id).map(key) }));
    return { ...state, accounts: accounts.map((a) => ({ ...a, personId: groups.get(`${a.sourceId}|${a.platformUserId}`) ?? null })), people, suggestions: [] };
  };
  const groupsOf = () => new Map(state.accounts.filter((a) => a.personId !== null).map((a) => [`${a.sourceId}|${a.platformUserId}`, a.personId as string]));
  return {
    ...calls,
    directory: () => {
      if (failRead) {
        failRead = false;
        return Promise.reject(new ApiError(500, 'internal', 'The service had a problem.'));
      }
      return Promise.resolve(state);
    },
    linkAccounts: ({ a, b }: { a: { sourceId: string; platformUserId: string }; b: { sourceId: string; platformUserId: string } }) => {
      calls.linked.push({ a, b });
      if (opts.failWrite !== undefined) return Promise.reject(opts.failWrite);
      const groups = groupsOf();
      const id = state.accounts.find((x) => same(x, a))?.personId ?? state.accounts.find((x) => same(x, b))?.personId ?? `P${groups.size + 1}`;
      groups.set(`${a.sourceId}|${a.platformUserId}`, id);
      groups.set(`${b.sourceId}|${b.platformUserId}`, id);
      state = rebuild(state.accounts, groups);
      return Promise.resolve(state);
    },
    unlinkAccount: (k: { sourceId: string; platformUserId: string }) => {
      calls.unlinked.push(k);
      if (opts.failWrite !== undefined) return Promise.reject(opts.failWrite);
      const groups = groupsOf();
      const id = groups.get(`${k.sourceId}|${k.platformUserId}`);
      groups.delete(`${k.sourceId}|${k.platformUserId}`);
      // A person with one account left ends.
      for (const [account, person] of [...groups]) if (person === id && [...groups.values()].filter((p) => p === id).length < 2) groups.delete(account);
      state = rebuild(state.accounts, groups);
      return Promise.resolve(state);
    },
  } as unknown as IdentityApi & ApiClient & Calls;
}

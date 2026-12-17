// The persistence port for the directory: who the user is on each source, which accounts are one person, the teams the
// accounts belong to and which repos each account sees (F01 US6, AC-F01-6.1 to 6.3). Types only. It lives here, not in
// `directory`, so the SQLite adapter in `storage` (tier 1) can implement it without importing another section (ADR-0010).

import type { AccountKind } from './source-connector.js';

export const DIRECTORY_STORE_CONTRACT_VERSION = '2.0.0';

/** One account on one source: what the platform says about it. `isMeFor` is the owner it is the personal account of, or null. */
export interface PlatformAccountRow {
  /** The principal that owns the source the account was seen on. */
  ownerId: string;
  sourceId: string;
  platformUserId: string;
  login: string;
  displayName: string | null;
  email: string | null;
  /** Whether the platform vouches for `email`; null when it does not say. Only a verified email can link two accounts. */
  emailVerified: boolean | null;
  kind: AccountKind;
  /** The owner this account is the personal account of ("me" on that source); null for everyone else and for service accounts. */
  isMeFor: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
}

/** One human, however many accounts they have. */
export interface PersonRow {
  id: string;
  ownerId: string;
  displayName: string;
}

/** How two accounts came to be one person: the platform's verified email matched, or the user said so. */
export type LinkKind = 'email' | 'user';

/** An account that belongs to a person. An account belongs to at most one person. */
export interface PersonAccountRow {
  ownerId: string;
  personId: string;
  sourceId: string;
  platformUserId: string;
  linkKind: LinkKind;
  confirmedAt: number;
}

/** An account on a source, the way a link names it. */
export interface AccountKey {
  sourceId: string;
  platformUserId: string;
}

/** A pair the user unlinked: the same email match is not made again behind their back. The pair is unordered. */
export interface LinkRefusalRow {
  ownerId: string;
  a: AccountKey;
  b: AccountKey;
  refusedAt: number;
}

/** A team or group on a source, seeded from what the credential can read. */
export interface TeamRow {
  id: string;
  ownerId: string;
  sourceId: string;
  /** The platform's reference for the group; (ownerId, sourceId, groupRef) is unique. */
  groupRef: string;
  name: string;
  kind: 'team' | 'group';
  parent: string | null;
}

/** An account a credential can see in a repo (drives the "no access" states). */
export interface RepoAccessRow extends AccountKey {
  repoKey: string;
  seenAt: number;
}

export interface DirectoryStore {
  /** Inserts or updates by (sourceId, platformUserId). `firstSeenAt` of an existing row is kept; everything else is replaced. */
  putAccount(row: PlatformAccountRow): Promise<void>;
  account(sourceId: string, platformUserId: string): Promise<PlatformAccountRow | undefined>;
  /** Every account the owner's sources have, ordered by source then login. */
  accounts(ownerId: string): Promise<PlatformAccountRow[]>;
  /**
   * Says which account on a source is the owner's own ("me"): that account gets `isMeFor = ownerId` and every other account on
   * the source loses it. With `null` nobody is "me" there (the credential is a service account). A source has one "me" at most.
   */
  setMe(ownerId: string, sourceId: string, platformUserId: string | null): Promise<void>;

  putPerson(row: PersonRow): Promise<void>;
  person(id: string): Promise<PersonRow | undefined>;
  people(ownerId: string): Promise<PersonRow[]>;
  /** Removes the person and their links; the accounts stay. */
  removePerson(id: string): Promise<boolean>;

  /** Makes the account part of the person. An account already linked elsewhere moves. The account must exist. */
  link(row: PersonAccountRow): Promise<void>;
  /** Removes the account's link. True when there was one. Does not remember a refusal: `refuse` does. */
  unlink(sourceId: string, platformUserId: string): Promise<boolean>;
  links(ownerId: string): Promise<PersonAccountRow[]>;

  /** Remembers that the user separated two accounts. Replaces an earlier refusal of the same pair. */
  refuse(row: LinkRefusalRow): Promise<void>;
  refusals(ownerId: string): Promise<LinkRefusalRow[]>;
  /** Forgets the refusal of a pair (the user linked them again). True when there was one. */
  forgetRefusal(a: AccountKey, b: AccountKey): Promise<boolean>;

  /** Inserts or updates by (ownerId, sourceId, groupRef) and returns the stored row: an existing team keeps its id. */
  putTeam(row: TeamRow): Promise<TeamRow>;
  teams(ownerId: string): Promise<TeamRow[]>;
  /** Removes the source's teams whose group reference is not in `groupRefs` (the groups the credential no longer belongs to). Returns how many went. */
  retainTeams(ownerId: string, sourceId: string, groupRefs: readonly string[]): Promise<number>;
  /** Replaces the team's members with exactly these accounts, which must exist. */
  setMembers(teamId: string, members: readonly AccountKey[]): Promise<void>;
  members(teamId: string): Promise<AccountKey[]>;
  /** The teams an account belongs to. */
  teamsOf(sourceId: string, platformUserId: string): Promise<TeamRow[]>;

  /** Replaces what the account sees with exactly these repos, all seen at `seenAt`. */
  setRepoAccess(sourceId: string, platformUserId: string, repoKeys: readonly string[], seenAt: number): Promise<void>;
  repoAccess(sourceId: string, platformUserId: string): Promise<RepoAccessRow[]>;
  /** The accounts that see a repo. */
  accountsSeeing(sourceId: string, repoKey: string): Promise<AccountKey[]>;
}

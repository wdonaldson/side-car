// The persistence port for credential references: what a source or scope is told to use, and what the last test of it said
// (F12 T003). Types only. A reference names where a secret is kept (a path, an item name, a tool, an app id); no field of
// either row holds a secret, and an adapter refuses a row that does. It lives here, not in `credentials`, so the SQLite
// adapter in `storage` (tier 1) can implement it without importing another section (ADR-0010).

export const CREDENTIAL_STORE_CONTRACT_VERSION = '1.0.0';

export type CredentialKindName = 'file' | 'keychain' | 'cli-login' | 'ssh-key' | 'ssh-agent' | 'api-token' | 'github-app';
/** What the credential is used for: the connectors' API calls, or git (clone and fetch). */
export type CredentialPurposeName = 'api' | 'git';
/** Whose account it is: the user's own, a service account, or one several people use. The posting rule reads it. */
export type CredentialHolderName = 'personal' | 'service' | 'shared';

/** One credential reference. Unique on (`ownerId`, `scopeRef`, `purpose`): one credential per scope and purpose. */
export interface CredentialRefRow {
  id: string;
  /** The local principal that set it up. */
  ownerId: string;
  /** What the user calls it; shown instead of the locator when space is short. */
  name: string;
  /** The scope it applies to: a source id, an organisation or project key, or a repository key (the keys `scope_node` uses). */
  scopeRef: string;
  purpose: CredentialPurposeName;
  kind: CredentialKindName;
  /** A path, an item name, a tool, an app id: where the secret is kept, never the secret. At most 1,024 characters. */
  locator: string;
  holder: CredentialHolderName;
  /** A date the user recorded (UTC ms), or null. The platform's own answer is in the status. */
  expiresAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** What the last test of a credential said. */
export type CredentialResultName = 'ok' | 'unavailable' | 'rejected' | 'sso-required' | 'no-access' | 'unreachable' | 'git-failed';
export type CredentialGitResultName = 'ok' | 'failed' | 'not-run';
export type CredentialPermsWarningName = 'group-readable' | 'world-readable';

/** What the last test and the last use said about a credential, with no secret in it. At most one per reference. */
export interface CredentialStatusRow {
  credentialRefId: string;
  /** Who the platform says the credential is. */
  identityLogin: string | null;
  identityId: string | null;
  /** The scope names the platform reported, names only; null when it did not say. */
  scopes: readonly string[] | null;
  /** When the platform says the credential stops working (UTC ms), or null. */
  expiresAt: number | null;
  /** Set when the credential's file can be read by others; `permsMode` is the mode as an octal string (`644`). */
  permsWarning: CredentialPermsWarningName | null;
  permsMode: string | null;
  lastTestAt: number | null;
  lastResult: CredentialResultName | null;
  /** One short phrase the user can act on; never text from a platform's reply. */
  lastResultDetail: string | null;
  gitResult: CredentialGitResultName | null;
  /** The repository the git probe used, or null. */
  gitRepo: string | null;
}

/** Every method may throw for a row that holds a secret-shaped value; nothing of it is stored or named in the message. */
export interface CredentialStore {
  /** Inserts the reference, or replaces the one with the same id. False, and nothing stored, when another reference holds that owner, scope and purpose. */
  put(row: CredentialRefRow): Promise<boolean>;
  get(id: string): Promise<CredentialRefRow | undefined>;
  /** The owner's references, by scope and then purpose. */
  list(ownerId: string): Promise<CredentialRefRow[]>;
  /** The reference at exactly this scope, not an inherited one. */
  forScope(ownerId: string, scopeRef: string, purpose: CredentialPurposeName): Promise<CredentialRefRow | undefined>;
  /** Removes the reference and its status. True when there was one. */
  remove(id: string): Promise<boolean>;

  /** Inserts or replaces the status of a reference, which must exist. */
  putStatus(row: CredentialStatusRow): Promise<void>;
  status(credentialRefId: string): Promise<CredentialStatusRow | undefined>;
  /** The statuses of the owner's references. */
  statuses(ownerId: string): Promise<CredentialStatusRow[]>;
}

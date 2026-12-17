// The ways a credential can be reached (F12 plan D1). A kind says what it is for and where it fits; the rules for what its
// locator may hold are in locator.ts. Nothing here reads a secret.

import type { CredentialHolderName, CredentialKindName, CredentialPurposeName } from '@prdash/contracts';

// The words are the contract's (credential-store.ts), so a kind added there and not here fails the build; the migration's
// CHECK lists are tested against these arrays.
export const CREDENTIAL_KINDS = ['file', 'keychain', 'cli-login', 'ssh-key', 'ssh-agent', 'api-token', 'github-app'] as const satisfies readonly CredentialKindName[];
export type CredentialKindId = CredentialKindName;

/** `api` is what the connectors send; `git` is what clone and fetch use. The `engine` purpose belongs to F09 and F10. */
export const CREDENTIAL_PURPOSES = ['api', 'git'] as const satisfies readonly CredentialPurposeName[];
export type CredentialPurpose = CredentialPurposeName;

/** Who the account behind a credential belongs to; the posting rule reads it (F12 plan D9). */
export const HOLDERS = ['personal', 'service', 'shared'] as const satisfies readonly CredentialHolderName[];
export type Holder = CredentialHolderName;

export type CredentialPlatform = 'github' | 'ado';

export interface CredentialKind {
  readonly id: CredentialKindId;
  /** The words the add flow uses. */
  readonly label: string;
  readonly purposes: readonly CredentialPurpose[];
  /** The platforms it fits; the GitHub App is GitHub's alone, and `cli-login` names its own tool. */
  readonly platforms: readonly CredentialPlatform[];
  /** What the locator is, for a form's hint and an error. Never an example that looks like a secret. */
  readonly locatorHint: string;
}

const BOTH: readonly CredentialPlatform[] = ['github', 'ado'];

export const KINDS: Readonly<Record<CredentialKindId, CredentialKind>> = {
  file: { id: 'file', label: 'Token file', purposes: ['api'], platforms: BOTH, locatorHint: 'The path of a file that holds the token' },
  keychain: { id: 'keychain', label: 'Keychain item', purposes: ['api'], platforms: BOTH, locatorHint: 'The name of the keychain item, and optionally the account after "|"' },
  'cli-login': { id: 'cli-login', label: 'Command-line login', purposes: ['api'], platforms: BOTH, locatorHint: '"gh" or "az", and optionally a host' },
  'ssh-key': { id: 'ssh-key', label: 'SSH key file', purposes: ['git'], platforms: BOTH, locatorHint: 'The path of the private key file' },
  'ssh-agent': { id: 'ssh-agent', label: 'SSH agent', purposes: ['git'], platforms: BOTH, locatorHint: 'Nothing: the agent is found from your environment' },
  'api-token': { id: 'api-token', label: 'The API credential over HTTPS', purposes: ['git'], platforms: BOTH, locatorHint: 'The id of the API credential for the same scope' },
  'github-app': { id: 'github-app', label: 'GitHub App', purposes: ['api'], platforms: ['github'], locatorHint: 'The app id, the installation id and the path of the app\'s key file' },
};

export function isKind(value: unknown): value is CredentialKindId {
  return typeof value === 'string' && (CREDENTIAL_KINDS as readonly string[]).includes(value);
}
export const isPurpose = (value: unknown): value is CredentialPurpose => typeof value === 'string' && (CREDENTIAL_PURPOSES as readonly string[]).includes(value);
export const isHolder = (value: unknown): value is Holder => typeof value === 'string' && (HOLDERS as readonly string[]).includes(value);

/** The kinds the add flow offers for one purpose on one platform. */
export function kindsFor(purpose: CredentialPurpose, platform: CredentialPlatform): readonly CredentialKind[] {
  return CREDENTIAL_KINDS.map((id) => KINDS[id]).filter((k) => k.purposes.includes(purpose) && k.platforms.includes(platform));
}

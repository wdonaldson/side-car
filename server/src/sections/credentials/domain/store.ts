// The credentials section's types: the store port and its rows live in @prdash/contracts (credential-store.ts) so the SQLite
// adapter in `storage` can implement them; this section re-exports them for its own code and tests.
export type {
  CredentialGitResultName, CredentialHolderName, CredentialKindName, CredentialPermsWarningName, CredentialPurposeName, CredentialRefRow,
  CredentialResultName, CredentialStatusRow, CredentialStore,
} from '@prdash/contracts';

/** The tables the section owns, in the order its migration makes them. A test keeps the list in step with the migration. */
export const CREDENTIAL_TABLES = ['credential_ref', 'credential_status'] as const;

// Public surface of `credentials` (tier 1, ADR-0005). Other sections import only from here. The section holds references to
// secrets and never a secret: a path, an item name, a tool, an app id. It reads the secret at the moment of use, into a
// `Secret`, and never stores, logs or returns it. F12 T002 starts it with the kinds, the locator rules and the scope chain; T003 adds the store over its two tables.
export const CREDENTIALS_NAMESPACE = 'prdash:credentials';
export { CREDENTIAL_KINDS, CREDENTIAL_PURPOSES, HOLDERS, KINDS, isHolder, isKind, isPurpose, kindsFor } from './domain/kinds.js';
export type { CredentialKind, CredentialKindId, CredentialPlatform, CredentialPurpose, Holder } from './domain/kinds.js';
export { LOOKS_LIKE_SECRET, MAX_LOCATOR_LENGTH, looksLikeSecret, parseLocator } from './domain/locator.js';
export type { LocatorOptions, LocatorProblem, LocatorProblemCode, ParsedLocator } from './domain/locator.js';
export { resolve, scopeChain } from './domain/resolve.js';
export type { Resolved, Scoped } from './domain/resolve.js';
export { CREDENTIAL_TABLES } from './domain/store.js';
export type { CredentialRefRow, CredentialStatusRow, CredentialStore } from './domain/store.js';
export { createMemoryCredentialStore } from './adapters/memory-credential-store.js';
export { CredentialError, createCredentialsService } from './app/service.js';
export type { CreateCredentialInput, CredentialErrorCode, CredentialWithStatus, CredentialsDeps, CredentialsService, GitCredential, StatusPatch } from './app/service.js';
export { createWarnings } from './app/warnings.js';
export type { ActivityEvent, ExpiringCredential, OpenPrCount, WarningActivity, Warnings, WarningsDeps } from './app/warnings.js';
export { EXPIRY_WARN_DAYS, expiryOf } from './domain/expiry.js';
export type { ExpiryFinding, ExpiryState } from './domain/expiry.js';
export { permsFinding } from './domain/perms.js';
export type { PermsFinding } from './domain/perms.js';
export { credentialLiveKeys } from './domain/live-keys.js';
export { credentialHandlers, credentialView, statusView } from './api/handlers.js';
export type { CredentialHandlerDeps } from './api/handlers.js';
export { CredentialUnavailable, isCredentialUnavailable } from './domain/errors.js';
export type { UnavailableReason } from './domain/errors.js';
export { createSourceCredentials } from './app/source-credentials.js';
export type { SourceTokenSources } from './app/source-credentials.js';
export { credentialWait } from './app/wait.js';
export { createFakeKeychain, createKeychain } from './adapters/keychain.js';
export type { KeychainPort } from './adapters/keychain.js';
export { createRunTool } from './adapters/run-tool.js';
export type { RunTool } from './adapters/run-tool.js';
export { installAskpass } from './adapters/askpass/askpass.js';
export type { GitProbeFailure, GitProbeResult } from './adapters/git-probe.js';
export type { GitPlatform } from './adapters/git-access.js';

import type { CredentialsService as Service } from './app/service.js';
import type { ExpiringCredential as Expiring } from './app/warnings.js';
/**
 * The credentials that end within 14 days or already have, with the open pull requests that depend on each; the ones with a count
 * are the Critical system item (AC-F12-4.2, DEP-4). Focus and the system-item list call this.
 */
export const expiringCredentials = (service: Pick<Service, 'expiringCredentials'>, now?: number): Promise<Expiring[]> => service.expiringCredentials(now);

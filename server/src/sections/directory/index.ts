// Public surface of `directory` (tier 4, ADR-0007). Other sections import only from here. The section knows who the user
// is on each source, which accounts are one person, the teams they belong to and which repos each account sees.
// Today: the table definitions, the in-memory store and the link rules. The SQLite store is in `storage`.
export const DIRECTORY_NAMESPACE = 'prdash:directory';
export { DIRECTORY_SCHEMA, DIRECTORY_TABLES } from './domain/schema.js';
export { canLink, emailKey, suggestLinks } from './domain/linking.js';
export type { CanLink, LinkSuggestion } from './domain/linking.js';
export { createMemoryDirectoryStore } from './adapters/memory-directory-store.js';
export type {
  AccountKey, DirectoryStore, LinkKind, LinkRefusalRow, PersonAccountRow, PersonRow, PlatformAccountRow, TeamRow,
} from './domain/directory.js';
export { createIdentityBuilder } from './app/identity.js';
export type { IdentityBuilder, IdentityBuilderDeps, RefreshResult } from './app/identity.js';
export { candidateLinks, looseEmailKey } from './domain/linking.js';
export { createLinkingService, LinkingError } from './app/linking.js';
export type {
  DirectoryAccountView, DirectoryPersonView, DirectorySuggestion, DirectoryView, LinkingDeps, LinkingErrorCode, LinkingService,
} from './app/linking.js';
export { directoryHandlers, directoryView } from './api/handlers.js';
export type { DirectoryHandlerDeps, DirectorySourceInfo } from './api/handlers.js';
export { DEGRADED_FEATURES, degradations } from './domain/degrade.js';
export type { Degradation, DegradedFeature, DegradeInput } from './domain/degrade.js';
export { createPersonOf } from './app/person-of.js';
export type { PersonOfDeps } from './app/person-of.js';

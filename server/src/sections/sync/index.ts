// Public surface of `sync` (tier 3, ADR-0011). Other sections import only from here. The section keeps the PR cache fresh:
// sources, polling, change events, rate budgets and exclusions. Today: its settings keys, the sources service and the scope tree over `scope_node`.
export { SYNC_DEFAULTS, SYNC_KEYS, registerSyncSettings } from './domain/settings.js';
export { createSourcesService, SourceError } from './app/sources.js';
export type { AddSourceInput, SourceCredentials, SourceDetails, SourceErrorCode, SourcesDeps, SourcesService } from './app/sources.js';
export { createScopeNodeTree } from './app/scope-tree.js';
export type { ScopeNodeTreeDeps } from './app/scope-tree.js';
export { sourceHandlers, sourceView } from './api/handlers.js';
export type { SourceHandlerDeps } from './api/handlers.js';
export { adoPlatform, githubPlatform } from './domain/platforms.js';
export type { SourcePlatform } from './domain/platforms.js';
export { createPrCache, PrCacheError } from './app/pr-cache.js';
export type { IngestInput, IngestOptions, IngestResult, InvolvementEntry, PrCache, PrCacheDeps } from './app/pr-cache.js';
export { keepEarlierRevisions, scopeKeyOf } from './domain/pr-cache.js';
export { deriveEvents, mentions } from './domain/derive-events.js';
export type { DeriveInput, DerivedEvent, MeAccount } from './domain/derive-events.js';
export { createCycle, CycleError, DEFAULT_OVERLAP_MS } from './app/cycle.js';
export type { Cycle, CycleDeps, CycleOptions, CycleResult } from './app/cycle.js';
export { createPollHandler, parsePollPayload, POLL_KIND, POLL_PAYLOAD_VERSION } from './app/poll-handler.js';
export type { PollHandler, PollHandlerDeps, PollPayload } from './app/poll-handler.js';
export { syncHandlers, syncNowKey } from './api/sync-handlers.js';
export type { SyncHandlerDeps } from './api/sync-handlers.js';
export { STALE_AFTER_INTERVALS, RUNNING_STALE_MS, syncSourceStatus } from './domain/status.js';
export { liveKeysFor } from './domain/live-keys.js';
export { createIdentityCapture, GROUPS_REFRESH_MS } from './app/identity-capture.js';
export type { CaptureResult, IdentityCapture, IdentityCaptureDeps } from './app/identity-capture.js';
export { createIdentityReader } from './app/identity-read.js';
export type { IdentityReader, SourceIdentityView } from './app/identity-read.js';

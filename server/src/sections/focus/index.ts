// Public surface of `focus` (tier 6, ADR-0014). Other sections import only from here. The section decides what needs the user
// now: the Focus list is derived on read from the queue, the criteria engine and the other sections' ports, and holds no table.
// Today: the local-state tables, the in-memory store and the logger namespace. The SQLite store is in `storage`.
export const FOCUS_NAMESPACE = 'prdash:focus';
export { FOCUS_SCHEMA, FOCUS_TABLES, MAX_AWAY_MS, MAX_NOTE_LENGTH } from './domain/schema.js';
export { createMemoryFocusStateStore } from './adapters/memory-focus-state-store.js';
export { FOCUS_DEFAULTS, FOCUS_KEYS, readFocusSettings, registerFocusSettings } from './app/settings.js';
export type { FocusSettings } from './app/settings.js';
export { selectCandidates } from './domain/candidates.js';
export type { Candidates, FocusCandidate } from './domain/candidates.js';
export { buildFocus } from './domain/build.js';
export type { FocusLocalState, FocusMatch, SystemAlertItem } from './domain/build.js';
export { FOCUS_REASONS, mentionedReason, ownerReason, raisedReason, requestedReason, yoursReason } from './domain/reasons/index.js';
export type { FocusReasonModule, ReasonContext, ReasonExtras } from './domain/reasons/index.js';
export { FOCUS_BRIDGE_FACTS, createFocusFactBridge } from './adapters/viewer-facts-bridge.js';
export type { FocusFactBridge } from './adapters/viewer-facts-bridge.js';
export { createFocusService } from './app/service.js';
export type { FocusService, FocusServiceDeps } from './app/service.js';
export { CREDENTIALS_LINK, CREDENTIAL_ALERT_PREFIX, credentialAlerts } from './app/alerts.js';
export { FOCUS_EVENT_KINDS, focusKeysFor } from './app/consumer.js';
export { focusHandlers } from './api/handlers.js';
export type { FocusHandlerDeps } from './api/handlers.js';

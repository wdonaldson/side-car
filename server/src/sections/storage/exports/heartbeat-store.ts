// The public surface of `storage` for heartbeat-store (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { cancelDrain, createHeartbeatWriter, openExistingDatabase, readJobDepth, readMetaValue, readPrincipalId, readWorkerHeartbeats, requestDrain } from '../adapters/heartbeat-store.js';
export type { WorkerHeartbeat } from '../adapters/heartbeat-store.js';

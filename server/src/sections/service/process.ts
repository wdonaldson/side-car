/**
 * The bodies of the two PM2 apps (ADR-0008): `bin/service.ts` and `bin/worker.ts` only read the environment and call these. The worker
 * is in `worker-process.ts` (its types in `worker-types.ts`, its gate and admission in `worker-gate.ts`, the engine priority in
 * `worker-nice.ts`, the start-up report in `worker-recovery.ts`) and the service in `service-process.ts`; this file re-exports them so
 * every import of it is as it was.
 */
export { HEARTBEAT_MS } from './worker-types.js';
export type { WorkerDeps, WorkerHandle, WorkerHandler, WorkerParts } from './worker-types.js';
export { startWorker } from './worker-process.js';
export { startService } from './service-process.js';
export type { ServiceDeps, ServiceHandle } from './service-process.js';

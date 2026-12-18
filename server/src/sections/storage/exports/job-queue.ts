// The public surface of `storage` for job-queue (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { CancelRequestedError, JobWaitError, LeaseLostError, createJobQueue, defaultBackoff, dispatchLease } from '../domain/job-queue.js';
export type { ChildProcessRecord, DispatchOptions, JobQueueAdmin, JobQueueDeps } from '../domain/job-queue.js';

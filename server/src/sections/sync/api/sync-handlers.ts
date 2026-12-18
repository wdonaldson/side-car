import type { Principal, SourceStore, SyncStateStore } from '@prdash/contracts';
import { routes, type SyncSourceStatus } from '@prdash/shared';
import { ApiFailure, handler, type Handler } from '../../../api.js';
import type { JobQueueAdmin } from '../../storage/index.js';
import { POLL_KIND, POLL_PAYLOAD_VERSION, type PollPayload } from '../app/poll-handler.js';
import { dataStateOf } from '../domain/data-state.js';
import { RUNNING_STALE_MS, STALE_AFTER_INTERVALS, syncSourceStatus } from '../domain/status.js';

/**
 * `GET /sync/status`, `GET /data-state` (F18 T036) and `POST /sync/now` (F01 T018). The status is read from the cycle rows the worker writes; Sync now puts a
 * manual poll on the job queue, which the worker leases at its next pass, past the active-hours gate (owner decision on #152).
 * Neither route holds a credential or talks to a platform: the service only reads the database and enqueues.
 */
export interface SyncHandlerDeps {
  stores: { sources: SourceStore; state: SyncStateStore };
  /** Enqueues the manual poll and tells an open one from a closed one. */
  queue: Pick<JobQueueAdmin, 'enqueue' | 'list'>;
  /** The person who owns the sources and the jobs: the one local user in phase 1. */
  principal: Principal;
  /** `sync.intervalMinutes` in ms: the status calls a source stale after three of them. */
  intervalMs(): Promise<number>;
  /** True while Pause all is on: the worker leases no sync then, so Sync now says so instead of answering `started` and waiting in silence (#652). */
  paused?(): boolean;
  /** How many open pull requests the snapshots hold (what is visible, exclusions applied). Absent, or throwing, the data state says the count is unknown. */
  openPrs?(): Promise<number>;
  now: () => number;
}

/** The key one click shares with the next: a second click on a source whose manual poll is still open joins it. */
export const syncNowKey = (sourceId: string): string => `sync-now:${sourceId}`;

const OPEN_STATES = new Set(['queued', 'deferred', 'leased', 'running']);

export function syncHandlers(deps: SyncHandlerDeps): Handler[] {
  const { stores, queue, now } = deps;

  async function statusOf(sourceId: string, displayName: string): Promise<SyncSourceStatus> {
    const [latest, latestOk, interval] = await Promise.all([stores.state.latestCycle(sourceId), stores.state.latestOkCycle(sourceId), deps.intervalMs()]);
    return syncSourceStatus({ sourceId, displayName, latest, latestOk, now: now(), staleAfterMs: STALE_AFTER_INTERVALS * interval });
  }

  /** A poll is running if its cycle says so (and a dead worker's does not count), or a manual one is still open on the queue. */
  async function pollOpen(sourceId: string): Promise<boolean> {
    const latest = await stores.state.latestCycle(sourceId);
    if (latest?.state === 'running' && now() - latest.startedAt < RUNNING_STALE_MS) return true;
    const open = (await queue.list({ kind: POLL_KIND })).filter((j) => OPEN_STATES.has(j.state) && (j.payload as Partial<PollPayload>).sourceId === sourceId && (j.payload as Partial<PollPayload>).manual === true);
    return open.length > 0;
  }

  return [
    handler(routes.syncStatus, async () => {
      const list = await stores.sources.list(deps.principal.id);
      return { sources: await Promise.all(list.map((s) => statusOf(s.id, s.displayName))) };
    }),
    // Why a screen may be empty, in one read: the sources, how each one's sync ended, and what the snapshots hold. It shares the
    // sync status's live key, so the first sync's progress reaches an open screen without polling.
    handler(routes.dataState, async () => {
      const list = await stores.sources.list(deps.principal.id);
      const facts = await Promise.all(list.map(async (s) => ({ status: await statusOf(s.id, s.displayName), latest: await stores.state.latestCycle(s.id) })));
      const openPrs = await (deps.openPrs?.() ?? Promise.resolve(null)).catch(() => null);
      return dataStateOf({ sources: facts, openPrs });
    }),
    handler(routes.syncNow, async ({ body }) => {
      const all = await stores.sources.list(deps.principal.id);
      const targets = body.sourceId === undefined ? all : all.filter((s) => s.id === body.sourceId);
      if (body.sourceId !== undefined && targets.length === 0) throw new ApiFailure(404, 'not-found', `There is no source ${body.sourceId}.`);
      if (deps.paused?.() === true) throw new ApiFailure(409, 'paused', 'Background work is paused (Pause all), so nothing syncs. Run `prdash resume` to continue.');
      const out: { sourceId: string; outcome: 'started' | 'joined' }[] = [];
      for (const s of targets) {
        const joined = await pollOpen(s.id);
        if (!joined) {
          const payload: PollPayload = { sourceId: s.id, manual: true };
          await queue.enqueue(POLL_KIND, POLL_PAYLOAD_VERSION, payload, deps.principal, { dedupeKey: syncNowKey(s.id), notBefore: now() });
        }
        out.push({ sourceId: s.id, outcome: joined ? 'joined' : 'started' });
      }
      return { sources: out };
    }),
  ] as unknown as Handler[];
}

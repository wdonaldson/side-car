import type { Principal, ReviewEngine, SettingsRegistry, SourceConnector, Ulid } from '@prdash/contracts';
import type { LoggerFactory, Registry } from '@prdash/core';
import { createActivity } from '../sections/activity/index.js';
import type { WorkerParts } from '../sections/service/process.js';
import { createSettings } from '../sections/settings/index.js';
import { createScopeNodeTree, type SourceCredentials } from '../sections/sync/index.js';
import { createSqliteActivityStore, createSqliteSettingsStore, createSqliteSourceStore, type Db } from '../sections/storage/index.js';

/**
 * The worker's composition root: every part the worker needs, built on its own database connection, so the cost ledger,
 * the breaker and the Activity log share one transaction with the job queue. Each section's part is its own file in this
 * folder (ADR-0025), listed by the generated `index.ts`.
 */
export interface WorkerWiring {
  engines: Registry<ReviewEngine>;
  /** The registered settings keys (`registrations.ts`): the resolver reads defaults and schemas from it. */
  settingKeys: SettingsRegistry;
  now: () => number;
  /** The registered connectors (`registrations.ts`): the poll reads each source through the one for its platform. Default: none registered. */
  connectors?: { list(): readonly SourceConnector[] };
  /**
   * The token source for a source. Default: the credentials section's, built on the worker's own database connection, so a poll
   * reads the credential the user set up at the moment it needs it (F12, #29). A test passes its own.
   */
  credentials?: SourceCredentials;
  /** The app's own environment, for the tools the credentials section starts (`gh`, `az`, the keychain). Default: empty. Only `bin/worker.ts` and `bin/foreground.ts` pass the real one. */
  env?: NodeJS.ProcessEnv;
}

/** What the worker is composed over: its own database connection, one person, and the folders it keeps. */
export interface WorkerArgs {
  db: Db;
  ulid: () => Ulid;
  principal: Principal;
  logs: LoggerFactory;
  dataDir: string;
  worktreeRoot: string;
  inUseWorktrees: () => readonly string[];
}

/** The user's local day as [midnight, next midnight) in epoch ms (time zone and DST are the system's). */
export function localDayWindow(at: number): { start: number; end: number } {
  const d = new Date(at);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return { start, end };
}

export const localDay = (at: number): string => {
  const d = new Date(at);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * What every contribution starts from: the database, the clock, the settings and the Activity log. A section builds what it owns from
 * this, and what others share (the change-event log, the source stores) it builds once with `once`, so a section asks for it by
 * importing the owner's accessor, in any order.
 */
export interface WorkerContext extends WorkerArgs {
  wiring: WorkerWiring;
  now: () => number;
  log: ReturnType<LoggerFactory['log']>;
  clock: { now: () => number; localDay: (at?: number) => string };
  ids: { ulid: () => Ulid };
  settings: ReturnType<typeof createSettings>;
  activityStore: ReturnType<typeof createSqliteActivityStore>;
  activity: ReturnType<typeof createActivity>;
  /** Writes an Activity entry as this person. A write is synchronous underneath, so one made inside a job's transaction joins it. */
  record: (data: Parameters<ReturnType<typeof createActivity>['recorder']['record']>[1]) => Promise<void>;
  /** Builds a shared part the first time it is asked for in this composition, and gives the same one after. */
  once<T>(key: string, make: () => T): T;
}

/** What one section adds to the worker. The composition merges every contribution (`worker-compose/index.ts`, generated): handlers and recurring jobs are joined, the rest taken from the one that sets it. */
export type WorkerContribution = (ctx: WorkerContext) => Partial<WorkerParts>;

export function createWorkerContext(wiring: WorkerWiring, args: WorkerArgs): WorkerContext {
  const { now } = wiring;
  const { db, ulid, principal, logs } = args;
  const log = logs.log('prdash:service:worker');
  const clock = { now, localDay: (at: number = now()): string => localDay(at) };
  const ids = { ulid };
  // Settings: the SQLite store, and the scope tree over sync's `scope_node` (an undiscovered scope falls back to its source's key chain).
  const settings = createSettings({ registry: wiring.settingKeys, store: createSqliteSettingsStore(db), tree: createScopeNodeTree({ sources: createSqliteSourceStore({ db }), ownerId: principal.id }), clock, ids });
  // The Activity log. A write is synchronous underneath, so one made inside a job's transaction joins it.
  const activityStore = createSqliteActivityStore(db);
  const activity = createActivity({ store: activityStore, clock, ids });
  const record: WorkerContext['record'] = (data) => activity.recorder.record(principal, data).then(() => undefined);
  const kept = new Map<string, unknown>();
  return {
    ...args,
    wiring,
    now,
    log,
    clock,
    ids,
    settings,
    activityStore,
    activity,
    record,
    once: <T,>(key: string, make: () => T): T => {
      if (!kept.has(key)) kept.set(key, make());
      return kept.get(key) as T;
    },
  };
}

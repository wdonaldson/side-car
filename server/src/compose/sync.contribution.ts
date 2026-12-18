import { isPaused } from '../sections/service/index.js';
import { GLOBAL } from '../sections/settings/index.js';
import { SYNC_DEFAULTS, SYNC_KEYS } from '../sections/sync/index.js';
import { createJobQueue, createSqliteJobStore, createSqliteSyncStateStore } from '../sections/storage/index.js';
import type { ServiceContribution } from './context.js';

export const sync: ServiceContribution = (ctx) => {
  const { db, now, ulid, principal, dataDir, sources, settings, prs } = ctx;
  return {
    sync: {
      stores: { sources, state: createSqliteSyncStateStore({ db }) },
      queue: createJobQueue({ store: createSqliteJobStore(db), now, ulid }),
      principal,
      paused: () => isPaused(dataDir),
      openPrs: async () => (await prs.list({ state: 'open' })).length,
      intervalMs: async () => (await settings.resolver.get<number>(SYNC_KEYS.intervalMinutes, GLOBAL, principal)).value * 60_000 || SYNC_DEFAULTS.intervalMinutes * 60_000,
      now,
    },
  };
};

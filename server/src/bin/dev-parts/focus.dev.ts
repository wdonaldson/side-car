import { createFocusService, createMemoryFocusStateStore, readFocusSettings } from '../../sections/focus/index.js';
import { DEV_QUEUE_PRINCIPAL } from '../../sections/ranking/index.js';
import type { DevContribution } from './context.js';
import { draftsOf, queuePortOf } from './queue.dev.js';

/** Focus on the same fixture queue and draft switch, with the criteria of the in-memory database and its own local state in memory. */
export const focusDev: DevContribution = (ctx) => {
  const { sources } = ctx;
  const focus = createFocusService({
    candidates: queuePortOf(ctx),
    showDrafts: draftsOf(ctx).get,
    criteria: sources.criteriaParts.service,
    engine: sources.criteriaParts.engine,
    scopeOf: (prKey) => ({ level: 'repo', key: prKey.replace(/[#!]\d+$/, '') }),
    state: createMemoryFocusStateStore(),
    settings: (who) => readFocusSettings(sources.settings, who),
    now: Date.now,
  });
  return { focus: { service: focus, principal: DEV_QUEUE_PRINCIPAL } };
};

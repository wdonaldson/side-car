import { createCriteriaEngine } from '../sections/criteria/index.js';
import { createFactProviders } from '../fact-providers.js';
import { GLOBAL, createTimeModel } from '../sections/settings/index.js';
import { createCacheQueuePort, createCriteriaMatcher, createEngineFacts, createQueue, criteriaByRepo, createViewSetFactory, RANKING_KEYS, readRankingSettings, showDraftsOf, sizeBudgetFor } from '../sections/ranking/index.js';
import { createIdentityReader } from '../sections/sync/index.js';
import { createSqliteSourceIdentityStore } from '../sections/storage/index.js';
import { criteriaOf } from './criteria.contribution.js';
import { directoryStoreOf } from './directory.contribution.js';
import type { ServiceContext, ServiceContribution } from './context.js';

/** What the queue reads: the PR cache through the exclusion filter, as the person signed in on each source. Focus reads the same candidates. */
export const queuePortOf = (ctx: ServiceContext) =>
  ctx.once('queuePort', () => {
    const { db, now, sources, settings, prs, logs } = ctx;
    const { criteriaMemo, personOf, version } = criteriaOf(ctx);
    const directoryStore = directoryStoreOf(ctx);
    // The queue reads the PR cache the worker keeps, through the exclusion filter, as the person signed in on each source (F02 T020).
    const identities = createIdentityReader({ stores: { sources, identities: createSqliteSourceIdentityStore({ db }) } });
    // The queue's own engine: the same providers over the same cache, but a list of PRs must not read file contents from a platform,
    // so the content check has no reader here and says unknown for a PR that changes a manifest or CI configuration (as it always did).
    const queuePort = createCacheQueuePort({
      prs,
      sources,
      identities,
      engineFacts: createEngineFacts({
        engine: (cache) => createCriteriaEngine({ providers: createFactProviders({ prs: cache, blobReader: () => undefined, belowReserve: () => false, criteria: criteriaMemo.list, personOf }) }),
        prs,
        now,
        version,
        ruleName: async (who, scopeKey, id) => {
          const rule = (await criteriaMemo.list({ level: 'repo', key: scopeKey }, who)).find((c) => c.id === id)?.then?.['rule'];
          return typeof rule === 'string' ? rule : undefined;
        },
        personName: async (id) => (await directoryStore.person(id))?.displayName,
      }),
      sizeBudgetFor: (who, scopeKey) => sizeBudgetFor(settings.resolver, who, { level: 'repo', key: scopeKey }),
      defaultP75Hours: async (who) => (await readRankingSettings(settings.resolver, who)).defaultP75Hours,
      workingWindow: async (who) => (await createTimeModel(settings).activeWindow(GLOBAL, who)).window,
      now,
      readinessLog: logs.log('prdash:facts:readiness'),
    });
    return queuePort;
  });

export const queueContribution: ServiceContribution = (ctx) => {
  const { now, principal, logs, settings } = ctx;
  const { criteria } = criteriaOf(ctx);
  const queuePort = queuePortOf(ctx);
  const viewsFor = createViewSetFactory({
    engine: criteria.engine,
    now,
    // What the views found is kept so the criteria panel can say a criterion has matched nothing for 30 days (F17 T019); a failed write is not the read's failure.
    observe: (who, results) => void criteria.service.observe({ scope: GLOBAL, results }, who).catch(() => undefined),
  });
  const queue = createQueue({
    port: queuePort,
    settings: (who) => readRankingSettings(settings.resolver, who),
    // The queue's views are the `view` criteria in force at Global, decided by the engine (F17 T015).
    // A repository with an override of its own (F17 T022) is judged by the criteria in force there; every other PR by Global's.
    views: async (who, records) => viewsFor(who, (await criteria.service.list(GLOBAL, who)).map((r) => r.criterion), await criteriaByRepo(criteria.service, who, records.map((r) => r.prKey))),
  });
  // The criteria editor's preview and explain judge a criterion over the same PRs with the same facts as the queue's views (F17 T024). The
  // matcher needs the queue's port, so this contribution adds it to the criteria routes the criteria contribution (merged before this one) mounted.
  const matcher = createCriteriaMatcher({
    engine: criteria.engine,
    now,
    port: queuePort,
    inForce: async (who, scope) => (await criteria.service.list(scope, who)).map((r) => r.criterion),
    showDrafts: (who) => showDraftsOf(settings.resolver, who),
  });
  return {
    criteria: { ...criteria.handlers, matcher },
    queue: {
      queue,
      principal,
      logs,
      drafts: {
        get: (who) => showDraftsOf(settings.resolver, who),
        set: (who, show) => settings.set(RANKING_KEYS.showDrafts, GLOBAL, show, who),
      },
    },
  };
};

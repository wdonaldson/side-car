import type { PrKey } from '@prdash/contracts';
import { createFocusService, credentialAlerts, readFocusSettings } from '../sections/focus/index.js';
import { showDraftsOf } from '../sections/ranking/index.js';
import { scopeKeyOf } from '../sections/sync/index.js';
import { createSqliteFocusStateStore } from '../sections/storage/index.js';
import { criteriaOf } from './criteria.contribution.js';
import { credentialsOf } from './credentials.contribution.js';
import { queuePortOf } from './queue.contribution.js';
import type { ServiceContribution } from './context.js';

export const focus: ServiceContribution = (ctx) => {
  const { db, now, principal, logs, settings } = ctx;
  const { criteria } = criteriaOf(ctx);
  const credentials = credentialsOf(ctx);
  const queuePort = queuePortOf(ctx);
  // Focus reads the same candidates as the queue, through the same draft setting, and the criteria in force at each PR's repository.
  const focus = createFocusService({
    candidates: queuePort,
    showDrafts: (who) => showDraftsOf(settings.resolver, who),
    criteria: criteria.service,
    engine: criteria.engine,
    scopeOf: (prKey) => ({ level: 'repo', key: scopeKeyOf(prKey as PrKey) }),
    state: createSqliteFocusStateStore(db),
    settings: (who) => readFocusSettings(settings.resolver, who),
    now,
    alerts: credentialAlerts(credentials),
  });
  return { focus: { service: focus, principal, logs } };
};

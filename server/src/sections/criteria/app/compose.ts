// One call that builds what the criteria routes need (F17 T011): the engine, the service over a unit of work, and the Activity and
// event recorder. The two composition roots (the real service and the development server) each call it with what they hold, so
// neither repeats the wiring. No fact provider is built here: the providers belong to the sections that own the facts, and the
// composition root passes the ones it has (`server/src/fact-providers.ts`).

import type { Clock, FactProvider, Ids, Principal, SettingsResolver, UnitOfWork } from '@prdash/contracts';
import type { CriteriaHandlerDeps } from '../api/handlers.js';
import { createCriteriaEngine, type Engine } from '../domain/engine.js';
import { loadBuiltinPack, type BuiltinPack } from './builtin.js';
import { activityAndEvent, createCriteriaService, type CriteriaService } from './service.js';

export interface Criteria {
  engine: Engine;
  service: CriteriaService;
  builtin: BuiltinPack;
  handlers: CriteriaHandlerDeps;
}

export function createCriteria(deps: { unitOfWork: UnitOfWork; resolver: SettingsResolver; ids: Ids; clock: Pick<Clock, 'now'>; principal: Principal; builtin?: BuiltinPack; providers?: readonly FactProvider[]; onChange?: () => void }): Criteria {
  const builtin = deps.builtin ?? loadBuiltinPack();
  const engine = createCriteriaEngine(deps.providers === undefined ? {} : { providers: deps.providers });
  const service = createCriteriaService({ unitOfWork: deps.unitOfWork, resolver: deps.resolver, engine, builtin, clock: deps.clock, ids: deps.ids, record: activityAndEvent({ ids: deps.ids }), ...(deps.onChange === undefined ? {} : { onChange: deps.onChange }) });
  return { engine, service, builtin, handlers: { service, engine, resolver: deps.resolver, principal: deps.principal } };
}

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { historyHandlers } from '../sections/activity/index.js';
import { focusHandlers } from '../sections/focus/index.js';
import { queueHandlers } from '../sections/ranking/index.js';
import type { SampleDeps } from '../sections/sample/index.js';
import { createUlids, readPrincipalId } from '../sections/storage/index.js';
import type { LoggerFactory } from '@prdash/core';
import type { ServiceArgs, ServiceComposed, ServiceContribution, ServiceParts, ServiceWiring } from './context.js';

/**
 * Sample data (F18 story 8, ADR-0024): the same composition again over a second, in-memory database, with no connectors, so the real
 * queue, Focus and History run over made-up PRs. The only thing it reads of the real data is whether a source exists. The data folder it
 * is given does not exist and is never created: nothing here writes to disk. The development server composes it the same way.
 */
export function sampleDepsOver(
  recompose: (wiring: ServiceWiring) => (args: ServiceArgs) => ServiceComposed,
  wiring: ServiceWiring,
  ctx: { hasSources: () => Promise<boolean>; logs: LoggerFactory },
): SampleDeps {
  return {
    hasSources: ctx.hasSources,
    now: wiring.now,
    logs: ctx.logs,
    build: (world) => {
      const c = recompose({ ...wiring, connectors: { list: () => [] }, now: world.now })({
        db: world.db, ulid: createUlids({ now: world.now }), principal: { id: readPrincipalId(world.db), kind: 'local' }, dataDir: join(tmpdir(), `prdash-sample-${process.pid}`), logs: ctx.logs,
      }) as Required<Pick<ServiceParts, 'queue' | 'history' | 'focus'>>; // this composition always builds all three
      return [...queueHandlers(c.queue), ...focusHandlers(c.focus), ...historyHandlers(c.history)];
    },
  };
}

export const sample: ServiceContribution = (ctx) => {
  const { principal, sources, wiring, logs } = ctx;
  return { sample: sampleDepsOver(ctx.recompose, wiring, { hasSources: async () => (await sources.list(principal.id)).length > 0, logs }) };
};

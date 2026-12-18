import type { FastifyInstance } from 'fastify';
import type { LoggerFactory } from '@prdash/core';
import { routes, type RouteDef } from '@prdash/shared';
import { ApiFailure, handler, mountRoutes, type Handler } from '../../../api.js';
import { loadPack } from '../adapters/load-pack.js';
import { buildWorld, type SampleWorld } from '../adapters/world.js';
import type { SamplePack } from '../domain/pack.js';

/** Sample data is answered under this prefix: a sample read is `/sample/api/v1/queue`. The web's sample client is the real one with `baseUrl: '/sample'`. */
export const SAMPLE_PREFIX = '/sample';

/**
 * The routes sample data answers: reads only, each one an explicit decision (ADR-0024). Everything else under the prefix, any method,
 * answers 409 `sample-data`. The sections' handler lists mix reads and writes (`POST /queue/settings`, the Focus snooze and hide
 * routes), so a handler is mounted only if its route is in this list; a test makes every other GET route say why it is not here.
 */
export const SAMPLE_ROUTES: readonly RouteDef[] = [routes.queue, routes.queueSettings, routes.history, routes.historyEntry, routes.focus, routes.focusCount, routes.focusWhy];

/** Every GET route that sample data does not answer, by its name in `routes`, and why. A new GET route must be in this list or in `SAMPLE_ROUTES`. */
export const NOT_SAMPLED: Readonly<Record<string, string>> = {
  version: 'About and the install are always the real ones',
  sources: 'Settings, Sources is always real: a source added there ends sample data',
  dataState: 'the shell hands NoData the phase "sample" itself, so no data state is read for sample data',
  syncStatus: 'the Synced chip is always real',
  credentials: 'Settings, Credentials is always real',
  credentialStatus: 'Settings, Credentials is always real',
  directory: 'Settings, accounts is always real',
  criteria: 'Settings, criteria is always real: the built-in criteria apply to sample data',
  criterion: 'Settings, criteria is always real',
  criterionVersions: 'Settings, criteria is always real',
  criteriaFacts: 'Settings, criteria is always real',
  criteriaFloors: 'Settings, criteria is always real',
  criteriaViews: 'Settings, criteria is always real',
  criteriaExplain: 'Settings, criteria is always real',
};

export interface SampleDeps {
  /** The one thing read from the real data: whether any source is connected. At one or more, sample data has ended (never mixed). */
  hasSources(): Promise<boolean>;
  /**
   * Builds the read handlers over the sample world: the composition root calls the real section composition with the world's in-memory
   * database, its clock and no connectors. Only handlers whose route is in `SAMPLE_ROUTES` are mounted.
   */
  build(world: SampleWorld): readonly Handler[];
  /** The real clock. */
  now: () => number;
  logs: LoggerFactory;
  /** The pack; default the committed `packs/sample-pack.json`. */
  pack?: SamplePack;
  /** The world is dropped after this long without a sample request. Default ten minutes. */
  idleMs?: number;
}

const keyOf = (r: RouteDef): string => `${r.method} ${r.path}`;
const IDLE_MS = 10 * 60_000;

/**
 * Mounts sample data under `/sample` (ADR-0024). The world, a second in-memory database seeded from the pack, is built on the first
 * request and dropped after ten idle minutes. No handler is given the real database: the only real read is `hasSources`.
 */
export async function registerSample(app: FastifyInstance, deps: SampleDeps): Promise<void> {
  const log = deps.logs.log('prdash:sample:world');
  const idleMs = deps.idleMs ?? IDLE_MS;
  let held: { world: SampleWorld; handlers: Map<string, Handler> } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const drop = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (held === undefined) return;
    held.world.close();
    held = undefined;
    log.info('sample.world-dropped', {});
  };
  const world = (): { world: SampleWorld; handlers: Map<string, Handler> } => {
    if (timer !== undefined) clearTimeout(timer);
    if (held === undefined) {
      const w = buildWorld(deps.pack ?? loadPack(), deps.now);
      const wanted = new Set(SAMPLE_ROUTES.map(keyOf));
      held = { world: w, handlers: new Map(deps.build(w).filter((h) => wanted.has(keyOf(h.route))).map((h) => [keyOf(h.route), h])) };
      log.info('sample.world-built', { prs: w.prs });
    }
    timer = setTimeout(drop, idleMs);
    timer.unref();
    return held;
  };

  const lazy = SAMPLE_ROUTES.map((route) => handler(route, (req) => {
    const h = world().handlers.get(keyOf(route));
    if (h === undefined) throw new ApiFailure(404, 'not-in-sample', 'Sample data has no such read.');
    return (h as Handler<typeof route>).handle(req);
  }));

  await app.register(async (sub) => {
    sub.addHook('onRequest', async (_req, reply) => {
      if (await deps.hasSources()) {
        drop();
        return reply.code(409).send({ error: 'sample-ended', detail: 'A source is connected, so sample data has ended.' });
      }
      return undefined;
    });
    mountRoutes(sub, lazy as unknown as Handler[]);
    // Every other method and path: sample data is read-only and nothing is changed (AC-F18-8.11).
    sub.route({
      method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      url: '/*',
      handler: async (_req, reply) => reply.code(409).send({ error: 'sample-data', detail: 'This is sample data; nothing was changed.' }),
    });
    sub.addHook('onClose', async () => drop());
  }, { prefix: SAMPLE_PREFIX });
}

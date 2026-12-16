import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { routes } from '@prdash/shared';
import { handler, mountRoutes } from './api.js';
import { actionHandlers, type ActionsDeps } from './sections/actions/index.js';
import { installLaunchGuard, type LaunchVerifier } from './sections/service/index.js';

export interface AppOptions {
  /** Launch token; every request must carry it (query once, then cookie). */
  readonly token: string;
  /** Accepts a one-time launch code (`prdash open`) in place of the token. */
  readonly launch?: LaunchVerifier;
  /** Folder holding the built web shell (web/dist). */
  readonly webRoot: string;
  /** The write path. Without it the service has no write routes at all. Composed by the caller, never by a worker. */
  readonly actions?: ActionsDeps;
}

/** Builds the local service. Callers bind it to the loopback address only. */
export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await installLaunchGuard(app, { token: opts.token, ...(opts.launch === undefined ? {} : { launch: opts.launch }) });

  app.get('/api/health', async () => ({ ok: true }));
  mountRoutes(app, [
    handler(routes.version, () => ({ api: 'v1' as const, app: 'prdash' })),
    ...(opts.actions === undefined ? [] : actionHandlers(opts.actions)),
  ]);

  if (existsSync(opts.webRoot)) {
    await app.register(fastifyStatic, { root: opts.webRoot, index: 'index.html' });
  } else {
    app.get('/', async (_req, reply) =>
      reply.type('text/html').send('<!doctype html><title>PR Review Dash</title><p>Web shell not built. Run <code>npm run build</code>.</p>'),
    );
  }
  return app;
}

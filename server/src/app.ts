import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { installLaunchGuard } from './sections/service/index.js';

export interface AppOptions {
  /** Launch token; every request must carry it (query once, then cookie). */
  readonly token: string;
  /** Folder holding the built web shell (web/dist). */
  readonly webRoot: string;
}

/** Builds the local service. Callers bind it to the loopback address only. */
export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await installLaunchGuard(app, { token: opts.token });

  app.get('/api/health', async () => ({ ok: true }));

  if (existsSync(opts.webRoot)) {
    await app.register(fastifyStatic, { root: opts.webRoot, index: 'index.html' });
  } else {
    app.get('/', async (_req, reply) =>
      reply.type('text/html').send('<!doctype html><title>PR Review Dash</title><p>Web shell not built. Run <code>npm run build</code>.</p>'),
    );
  }
  return app;
}

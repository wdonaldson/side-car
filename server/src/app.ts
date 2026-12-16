import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { TOKEN_COOKIE, TOKEN_PARAM } from '@prdash/shared';

export interface AppOptions {
  /** Launch token; every request must carry it (query once, then cookie). */
  readonly token: string;
  /** Folder holding the built web shell (web/dist). */
  readonly webRoot: string;
}

const sameToken = (a: string | undefined, b: string): boolean => {
  if (a === undefined) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Builds the local service. Callers bind it to the loopback address only. */
export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(cookie);

  app.addHook('onRequest', async (req, reply) => {
    const fromQuery = (req.query as Record<string, string | undefined>)[TOKEN_PARAM];
    if (sameToken(fromQuery, opts.token)) {
      void reply.setCookie(TOKEN_COOKIE, opts.token, { path: '/', httpOnly: true, sameSite: 'strict' });
      return;
    }
    if (sameToken(req.cookies[TOKEN_COOKIE], opts.token)) return;
    return reply.code(401).type('text/plain').send('Open PR Review Dash from the link the service printed.');
  });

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

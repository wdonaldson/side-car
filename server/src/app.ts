import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { routes, type AboutItem, type SchemaInfo } from '@prdash/shared';
import { handler, mountRoutes } from './api.js';
import { actionHandlers, type ActionsDeps } from './sections/actions/index.js';
import { credentialHandlers, type CredentialHandlerDeps } from './sections/credentials/index.js';
import { criteriaHandlers, type CriteriaHandlerDeps } from './sections/criteria/index.js';
import { directoryHandlers, type DirectoryHandlerDeps } from './sections/directory/index.js';
import { historyHandlers, type HistoryHandlerDeps } from './sections/activity/index.js';
import { focusHandlers, type FocusHandlerDeps } from './sections/focus/index.js';
import { registerSample, type SampleDeps } from './sections/sample/index.js';
import { queueHandlers, type QueueHandlerDeps } from './sections/ranking/index.js';
import { sourceHandlers, syncHandlers, type SourceHandlerDeps, type SyncHandlerDeps } from './sections/sync/index.js';
import { installLaunchGuard, registerLive, type LaunchVerifier, type LiveDeps } from './sections/service/index.js';
import { APP_VERSION, LICENCE } from './version.js';

export interface AppOptions {
  /** Launch token; every request must carry it (query once, then cookie). */
  readonly token: string;
  /** Accepts a one-time launch code (`prdash open`) in place of the token. */
  readonly launch?: LaunchVerifier;
  /** Folder holding the built web shell (web/dist). */
  readonly webRoot: string;
  /** The write path. Without it the service has no write routes at all. Composed by the caller, never by a worker. */
  readonly actions?: ActionsDeps;
  /** The History read routes. Without it the service has no History routes. Composed by the caller. */
  readonly history?: HistoryHandlerDeps;
  /** The Full queue read route. Without it the service has no queue route. Composed by the caller. */
  readonly queue?: QueueHandlerDeps;
  /** The Focus read routes (F03). Without it the service has none. Composed by the caller, which holds the queue, the criteria and the database. */
  readonly focus?: FocusHandlerDeps;
  /** Sample data (F18 story 8): made-up PRs from a committed pack, read-only under `/sample`. Without it there is no `/sample`. Composed by the caller, which holds the real read services. */
  readonly sample?: SampleDeps;
  /** The sources routes (Settings → Sources). Without it the service has none. Composed by the caller, which holds the credentials. */
  readonly sources?: SourceHandlerDeps;
  /** The credentials routes (Settings → Credentials): references only, never a secret. Without it the service has none. Composed by the caller, which holds the database. */
  readonly credentials?: CredentialHandlerDeps;
  /** Sync status and Sync now. Without it the service has neither route. Composed by the caller, which holds the database and the job queue. */
  readonly sync?: SyncHandlerDeps;
  /** Who I am on each source and who is one person, with link and unlink. Without it the service has no directory routes. Composed by the caller, which holds the database. */
  readonly directory?: DirectoryHandlerDeps;
  /** Views, urgency, auto-review and the rest as data: list, save, restore and the fact catalogue (F17). Without it the service has no criteria routes. Composed by the caller, which holds the database. */
  readonly criteria?: CriteriaHandlerDeps;
  /** The live channel: a WebSocket that says which data to read again when the worker records a change. Without it the service has none. */
  readonly live?: LiveDeps;
  /** What About shows besides the version: the data folder, the connected sources and the engines. Ids only, never a secret. */
  readonly about?: { readonly dataDir?: string; readonly sources?: readonly AboutItem[]; readonly engines?: readonly AboutItem[];
    /** The database schema against this build, read when asked (it changes on an upgrade). Without it About shows no database line. */
    readonly database?: () => SchemaInfo | undefined;
  };
}

/** Builds the local service. Callers bind it to the loopback address only. */
export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await installLaunchGuard(app, { token: opts.token, ...(opts.launch === undefined ? {} : { launch: opts.launch }) });

  if (opts.live !== undefined) await registerLive(app, opts.live);
  if (opts.sample !== undefined) await registerSample(app, opts.sample);

  app.get('/api/health', async () => ({ ok: true }));
  mountRoutes(app, [
    handler(routes.version, () => {
      const schema = opts.about?.database?.();
      return {
        api: 'v1' as const,
        app: 'prdash',
        version: APP_VERSION,
        dataDir: opts.about?.dataDir ?? '',
        licence: LICENCE,
        sources: (opts.about?.sources ?? []).map(({ id }) => ({ id })),
        engines: (opts.about?.engines ?? []).map(({ id }) => ({ id })),
        ...(schema === undefined ? {} : { schema }),
      };
    }),
    ...(opts.actions === undefined ? [] : actionHandlers(opts.actions)),
    ...(opts.history === undefined ? [] : historyHandlers(opts.history)),
    ...(opts.queue === undefined ? [] : queueHandlers(opts.queue)),
    ...(opts.focus === undefined ? [] : focusHandlers(opts.focus)),
    ...(opts.sources === undefined ? [] : sourceHandlers(opts.sources)),
    ...(opts.credentials === undefined ? [] : credentialHandlers(opts.credentials)),
    ...(opts.sync === undefined ? [] : syncHandlers(opts.sync)),
    ...(opts.directory === undefined ? [] : directoryHandlers(opts.directory)),
    ...(opts.criteria === undefined ? [] : criteriaHandlers(opts.criteria)),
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

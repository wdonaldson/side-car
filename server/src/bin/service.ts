import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT } from '@prdash/shared';
import { connectorLogs, connectors, engines, settingKeys } from '../registrations.js';
import { resolveDataDir } from '../sections/service/data-dir.js';
import { AnotherInstanceError, EXIT_ANOTHER_INSTANCE } from '../sections/service/lock.js';
import { createRotatingLogs } from '../sections/service/logging.js';
import { EXIT_DATABASE_VERSION, isDatabaseVersionError } from '../sections/service/version-guard.js';
import { startService } from '../sections/service/process.js';
import { serviceCompose } from '../service-handlers.js';
import { APP_VERSION } from '../version.js';

// The prdash-service PM2 app (ADR-0008): the local HTTP service. It writes `run/service.json` (port, launch token,
// owner-only) for the launcher. The worker is a separate process; SQLite is the only channel between them.
const dataDir = resolveDataDir(process.env);
const rotating = await createRotatingLogs({ dataDir, name: 'prdash-service' });
connectorLogs.attach(rotating.factory);
const log = rotating.factory.log('prdash:service:process');
let service;
try {
  service = await startService({
    dataDir,
    ...(process.env['PRDASH_TOKEN'] ? { token: process.env['PRDASH_TOKEN'] } : {}),
    port: Number(process.env['PRDASH_PORT'] ?? DEFAULT_PORT),
    webRoot: fileURLToPath(new URL('../../../web/dist', import.meta.url)),
    now: Date.now,
    logs: rotating.factory,
    about: { sources: connectors.list(), engines: engines.list() },
    appVersion: APP_VERSION,
    compose: serviceCompose({ settingKeys, connectors, env: process.env, now: Date.now }),
  });
} catch (e) {
  const another = e instanceof AnotherInstanceError;
  const wrongVersion = isDatabaseVersionError(e);
  log.error(another ? 'service.another-instance' : wrongVersion ? 'service.database-version' : 'service.start-failed', { error: e instanceof Error ? e.message : String(e) });
  await rotating.close();
  process.exit(another ? EXIT_ANOTHER_INSTANCE : wrongVersion ? EXIT_DATABASE_VERSION : 1);
}
log.info('service.ready', { version: APP_VERSION });

let stopping = false;
const shutdown = (signal: string): void => {
  if (stopping) return;
  stopping = true;
  log.info('service.stopping', { signal });
  void service.stop().then(() => rotating.close()).then(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

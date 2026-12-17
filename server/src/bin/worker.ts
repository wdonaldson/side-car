import { connectorLogs, connectors, engines, settingKeys } from '../registrations.js';
import { hostEnvironmentFrom } from '../sections/service/environment.js';
import { EXIT_ANOTHER_INSTANCE, AnotherInstanceError } from '../sections/service/lock.js';
import { resolveDataDir } from '../sections/service/data-dir.js';
import { createRotatingLogs } from '../sections/service/logging.js';
import { EXIT_DATABASE_VERSION, isDatabaseVersionError } from '../sections/service/version-guard.js';
import { startWorker } from '../sections/service/process.js';
import { APP_VERSION } from '../version.js';
import { workerCompose } from '../worker-handlers.js';

// The prdash-worker PM2 app (ADR-0008, ADR-0009): background jobs. It never migrates the database; the launcher does that
// before PM2 starts anything. A second worker on the same data dir exits with a code PM2 does not restart.
const dataDir = resolveDataDir(process.env);
const rotating = await createRotatingLogs({ dataDir, name: 'prdash-worker' });
connectorLogs.attach(rotating.factory);
const log = rotating.factory.log('prdash:service:process');
let worker;
try {
  worker = await startWorker({ dataDir, appVersion: APP_VERSION, now: Date.now, logs: rotating.factory, compose: workerCompose({ engines, settingKeys, connectors, env: process.env, now: Date.now, environment: hostEnvironmentFrom(process.env) }) });
} catch (e) {
  const another = e instanceof AnotherInstanceError;
  const wrongVersion = isDatabaseVersionError(e);
  log.error(another ? 'worker.another-instance' : wrongVersion ? 'worker.database-version' : 'worker.start-failed', { error: e instanceof Error ? e.message : String(e) });
  await rotating.close();
  process.exit(another ? EXIT_ANOTHER_INSTANCE : wrongVersion ? EXIT_DATABASE_VERSION : 1);
}
void worker.poll();

let stopping = false;
const shutdown = (signal: string): void => {
  if (stopping) return;
  stopping = true;
  log.info('worker.stopping', { signal });
  // Running jobs get 15 s to finish (PM2's kill_timeout is 20 s); the rest keep their lease and are recovered on the next start.
  void worker.stop({ graceMs: 15_000 }).then(() => rotating.close()).then(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

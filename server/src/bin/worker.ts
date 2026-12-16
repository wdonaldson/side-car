import { resolveDataDir } from '../sections/service/data-dir.js';
import { createRotatingLogs } from '../sections/service/logging.js';
import { startWorker } from '../sections/service/process.js';
import { APP_VERSION } from '../version.js';

// The prdash-worker PM2 app (ADR-0008): background jobs. It never migrates the database; the launcher does that
// before PM2 starts anything. Draining on upgrade and the single-instance lock are T064 (ADR-0009).
const dataDir = resolveDataDir(process.env);
const rotating = await createRotatingLogs({ dataDir, name: 'prdash-worker' });
const log = rotating.factory.log('prdash:service:process');
let worker;
try {
  worker = await startWorker({ dataDir, appVersion: APP_VERSION, now: Date.now, logs: rotating.factory });
} catch (e) {
  log.error('worker.start-failed', { error: e instanceof Error ? e.message : String(e) });
  await rotating.close();
  process.exit(1);
}

let stopping = false;
const shutdown = (signal: string): void => {
  if (stopping) return;
  stopping = true;
  log.info('worker.stopping', { signal });
  void worker.stop().then(() => rotating.close()).then(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

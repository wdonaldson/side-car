import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { DEFAULT_PORT } from '@prdash/shared';
import { connectorLogs, connectors, engines, settingKeys } from '../registrations.js';
import { resolveDataDir } from '../sections/service/data-dir.js';
import { AnotherInstanceError, EXIT_ANOTHER_INSTANCE } from '../sections/service/lock.js';
import { createRotatingLogs } from '../sections/service/logging.js';
import { addressWithoutToken, createRealOpener, openApp } from '../sections/service/open.js';
import { startService, startWorker } from '../sections/service/process.js';
import { readStatus } from '../sections/service/status.js';
import { MigrationFailedError, MIGRATIONS, NewerDatabaseError, openStorage } from '../sections/storage/index.js';
import { EXIT_DATABASE_VERSION, assertNotNewer, checkDatabaseVersion, isDatabaseVersionError } from '../sections/service/version-guard.js';
import { APP_VERSION } from '../version.js';
import { serviceCompose } from '../service-handlers.js';
import { workerCompose } from '../worker-handlers.js';

/**
 * Foreground mode: the service and the worker in one process, with no PM2 (the spec's "PM2 not installed" edge case,
 * plan.md Constraints). `npm start` and `prdash run` with no PR start it. It does what `prdash start` does before it
 * hands the apps to PM2: refuse a database newer than this build, refuse when PM2's apps already run, migrate with a
 * backup. It then starts the same two roots as `bin/service.ts` and `bin/worker.ts` and stops both on Ctrl-C.
 * Background work lasts only as long as this terminal; for always-on work use `prdash start` (PM2).
 */
const dataDir = resolveDataDir(process.env);
const say = (s: string): void => void process.stdout.write(`${s}\n`);
const stop = (s: string, code = 1): never => {
  process.stderr.write(`${s}\n`);
  process.exit(code);
};

const status = readStatus({ dataDir, now: Date.now });
if (status.service.running || status.worker.running) {
  stop(`PR Review Dash is already running (${[status.service.running ? 'service' : '', status.worker.running ? 'worker' : ''].filter(Boolean).join(' and ')}). Run \`prdash open\` to use it, or \`prdash stop\` first.`, EXIT_ANOTHER_INSTANCE);
}

try {
  assertNotNewer(checkDatabaseVersion({ dataDir, migrations: MIGRATIONS, appVersion: APP_VERSION }));
  const { db, from, to, backupPath } = await openStorage({ dataDir, migrations: MIGRATIONS, appVersion: APP_VERSION, now: Date.now });
  db.close();
  if (from !== to) say(from === 0 ? `Created the database (schema ${to}).` : `Upgraded the database from version ${from} to ${to}. The backup is ${backupPath ?? 'in ' + join(dataDir, 'backups')}.`);
} catch (e) {
  if (e instanceof MigrationFailedError || e instanceof NewerDatabaseError) stop(e.message);
  throw e;
}

const serviceLogs = await createRotatingLogs({ dataDir, name: 'prdash-service' });
const workerLogs = await createRotatingLogs({ dataDir, name: 'prdash-worker' });
// The connectors run in both halves (Sources in the service, polls in the worker): their lines go to both logs.
connectorLogs.attach(serviceLogs.factory, workerLogs.factory);
const log = serviceLogs.factory.log('prdash:service:process');
const closeLogs = async (): Promise<void> => {
  await serviceLogs.close();
  await workerLogs.close();
};

let service;
let worker;
try {
  service = await startService({
    dataDir,
    ...(process.env['PRDASH_TOKEN'] ? { token: process.env['PRDASH_TOKEN'] } : {}),
    port: Number(process.env['PRDASH_PORT'] ?? DEFAULT_PORT),
    webRoot: fileURLToPath(new URL('../../../web/dist', import.meta.url)),
    now: Date.now,
    logs: serviceLogs.factory,
    about: { sources: connectors.list(), engines: engines.list() },
    appVersion: APP_VERSION,
    compose: serviceCompose({ settingKeys, connectors, env: process.env, now: Date.now }),
  });
  worker = await startWorker({ dataDir, appVersion: APP_VERSION, now: Date.now, logs: workerLogs.factory, compose: workerCompose({ engines, settingKeys, connectors, env: process.env, now: Date.now }) });
} catch (e) {
  const another = e instanceof AnotherInstanceError;
  const wrongVersion = isDatabaseVersionError(e);
  log.error(another ? 'foreground.another-instance' : wrongVersion ? 'foreground.database-version' : 'foreground.start-failed', { error: e instanceof Error ? e.message : String(e) });
  await service?.stop().catch(() => undefined);
  await closeLogs();
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(another ? EXIT_ANOTHER_INSTANCE : wrongVersion ? EXIT_DATABASE_VERSION : 1);
}
void worker.poll();
log.info('foreground.ready', { version: APP_VERSION });

// Never the handle's own url: it carries the launch token, which must not reach a terminal's scrollback or a captured log (ADR-0005).
const address = addressWithoutToken(service.url);
say(`PR Review Dash is running in the foreground: ${address}`);
say('Background work, including automatic reviews, runs only while this terminal is open. For work that keeps going, use `prdash start` (it needs PM2). Press Ctrl-C to stop.');
if (process.env['PRDASH_NO_OPEN'] === undefined && process.env['CI'] === undefined) {
  const opened = await openApp({ dataDir, now: Date.now, opener: createRealOpener(process.platform, process.env), print: false });
  if (opened.kind === 'failed') say(`${opened.error}.\nOpen this address in a browser yourself; it works once, for a minute, and does not contain your token: ${opened.url}`);
} else {
  say('Run `prdash open` to open it in your browser; the address above has no token in it.');
}

let stopping = false;
const shutdown = (signal: string): void => {
  if (stopping) return;
  stopping = true;
  log.info('foreground.stopping', { signal });
  // Running jobs get 15 s to finish, as under PM2; the rest keep their lease and are recovered on the next start.
  void worker
    .stop({ graceMs: 15_000 })
    .then(() => service.stop())
    .then(closeLogs)
    .then(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

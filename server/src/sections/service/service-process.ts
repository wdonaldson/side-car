import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOOPBACK_HOST, TOKEN_PARAM } from '@prdash/shared';
import type { Principal, Ulid } from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import type { AddressInfo } from 'node:net';
import { buildApp, type AppOptions } from '../../app.js';
import { MIGRATIONS, createUlids, openStorage, readPrincipalId, type Db } from '../storage/index.js';
import { runDir, serviceInfoPath } from './data-dir.js';
import { describeDatabase } from './about-database.js';
import { createLaunchVerifier, removeToken, writeToken } from './launch-code.js';
import { assertNotNewer, checkDatabaseVersion } from './version-guard.js';
import { acquireLock } from './lock.js';
import { realProcessOps, type ProcessOps } from './processes.js';

/** The body of the service's PM2 app (ADR-0008): `bin/service.ts` only reads the environment and calls this. */

export interface ServiceDeps {
  dataDir: string;
  /** The per-launch token; made here when not given. */
  token?: string;
  port: number;
  webRoot: string;
  now: () => number;
  logs: LoggerFactory;
  pid?: number;
  processes?: ProcessOps;
  /** The connected sources and registered engines About lists (ids only). */
  about?: { sources?: readonly { id: string }[]; engines?: readonly { id: string }[] };
  /** The running version, published in `run/service.json` for `prdash status`. */
  appVersion?: string;
  /**
   * What the service serves from the database (the sync status, Sync now, the live channel, the directory), built on the service's own connection
   * once the database is open: `bin/service.ts` passes `serviceCompose`. With no database yet (a first run before the launcher has
   * migrated one, a test) the service mounts none of it.
   */
  compose?: (ctx: { db: Db; ulid: () => Ulid; principal: Principal; dataDir: string; logs: LoggerFactory }) => Pick<AppOptions, 'sync' | 'live' | 'directory' | 'sources' | 'credentials' | 'queue' | 'history' | 'criteria' | 'focus' | 'sample'>;
}

export interface ServiceHandle {
  /** The URL with the launch token, as `prdash start` prints it. */
  url: string;
  stop(): Promise<void>;
}

export async function startService(deps: ServiceDeps): Promise<ServiceHandle> {
  const log = deps.logs.log('prdash:service:http');
  const token = deps.token ?? randomBytes(24).toString('base64url');
  // An older build never serves next to a newer database (ADR-0020): refuse before taking the lock or the port.
  assertNotNewer(checkDatabaseVersion({ dataDir: deps.dataDir, migrations: MIGRATIONS, appVersion: deps.appVersion ?? '' }));
  // One service per data dir: it owns the port and the token file (ADR-0009).
  mkdirSync(runDir(deps.dataDir), { recursive: true });
  const lock = acquireLock({ path: join(runDir(deps.dataDir), 'service.lock'), name: 'service', pid: deps.pid ?? process.pid, processes: deps.processes ?? realProcessOps, now: deps.now });
  // The launcher migrated the database before PM2 started this process; the service never migrates. Where there is none yet, the
  // service has nothing to read, so it mounts none of what comes from the database.
  let db: Db | undefined;
  let parts: ReturnType<NonNullable<ServiceDeps['compose']>> | undefined;
  try {
    if (deps.compose !== undefined && existsSync(join(deps.dataDir, 'review-queue.db'))) {
      ({ db } = await openStorage({ dataDir: deps.dataDir, migrations: MIGRATIONS, appVersion: deps.appVersion ?? '', now: deps.now, migrate: false, logs: deps.logs }));
      parts = deps.compose({ db, ulid: createUlids({ now: deps.now }), principal: { id: readPrincipalId(db), kind: 'local' }, dataDir: deps.dataDir, logs: deps.logs });
    }
  } catch (e) {
    db?.close();
    lock.release();
    throw e;
  }
  let app: Awaited<ReturnType<typeof buildApp>>;
  try {
    app = await buildApp({
      token,
      webRoot: deps.webRoot,
      launch: createLaunchVerifier({ token, now: deps.now }),
      about: { dataDir: deps.dataDir, ...deps.about, database: () => describeDatabase({ dataDir: deps.dataDir, migrations: MIGRATIONS, appVersion: deps.appVersion ?? '' }) },
      ...(parts?.sync === undefined ? {} : { sync: parts.sync }),
      ...(parts?.live === undefined ? {} : { live: parts.live }),
      ...(parts?.directory === undefined ? {} : { directory: parts.directory }),
      ...(parts?.sources === undefined ? {} : { sources: parts.sources }),
      ...(parts?.credentials === undefined ? {} : { credentials: parts.credentials }),
      ...(parts?.queue === undefined ? {} : { queue: parts.queue }),
      ...(parts?.history === undefined ? {} : { history: parts.history }),
      ...(parts?.criteria === undefined ? {} : { criteria: parts.criteria }),
      ...(parts?.focus === undefined ? {} : { focus: parts.focus }),
      ...(parts?.sample === undefined ? {} : { sample: parts.sample }),
    });
    await app.listen({ host: LOOPBACK_HOST, port: deps.port });
  } catch (e) {
    db?.close();
    lock.release();
    throw e;
  }
  const { port } = app.server.address() as AddressInfo;
  /** With the token: for a caller in this process (the dev server, tests). Nothing on disk or in a terminal carries it. */
  const url = `http://${LOOPBACK_HOST}:${port}/?${TOKEN_PARAM}=${token}`;

  // Where this service is, for `prdash start`, `status` and `open`: no token in it. The token is `run/token`, owner-only,
  // new at every start (ADR-0020); `prdash open` makes a one-time launch code from it.
  mkdirSync(runDir(deps.dataDir), { recursive: true });
  writeToken(deps.dataDir, token);
  const info = serviceInfoPath(deps.dataDir);
  writeFileSync(info, JSON.stringify({ pid: process.pid, port, url: `http://${LOOPBACK_HOST}:${port}/`, startedAt: deps.now(), ...(deps.appVersion === undefined ? {} : { version: deps.appVersion }) }), { mode: 0o600 });
  chmodSync(info, 0o600);
  log.info('service.listening', { port, pid: process.pid });

  return {
    url,
    async stop() {
      rmSync(info, { force: true });
      removeToken(deps.dataDir);
      await app.close();
      db?.close();
      lock.release();
      log.info('service.stopped', { port });
    },
  };
}

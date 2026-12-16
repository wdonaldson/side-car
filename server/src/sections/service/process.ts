import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { LOOPBACK_HOST, TOKEN_PARAM } from '@prdash/shared';
import type { JobRecord } from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import type { AddressInfo } from 'node:net';
import { buildApp } from '../../app.js';
import { MIGRATIONS, createJobQueue, createSqliteJobStore, createUlids, openStorage } from '../storage/index.js';
import { runDir, serviceInfoPath } from './data-dir.js';

/** The bodies of the two PM2 apps (ADR-0008): `bin/service.ts` and `bin/worker.ts` only read the environment and call these. */


export const HEARTBEAT_MS = 15_000;

export interface WorkerDeps {
  dataDir: string;
  appVersion: string;
  now: () => number;
  logs: LoggerFactory;
  heartbeatMs?: number;
  /** Runs `fn` every `ms` and returns a function that stops it. Replaced in tests. */
  schedule?: (fn: () => void, ms: number) => () => void;
}

export interface WorkerHandle {
  /** Jobs whose lease had expired, put back on the queue (or failed) at start-up. */
  recovered: JobRecord[];
  stop(): Promise<void>;
}

const everyReal = (fn: () => void, ms: number): (() => void) => {
  const t = setInterval(fn, ms);
  return () => clearInterval(t);
};

export async function startWorker(deps: WorkerDeps): Promise<WorkerHandle> {
  const log = deps.logs.log('prdash:service:worker');
  // The launcher migrated the database before PM2 started this process; a worker never migrates.
  const { db } = await openStorage({ dataDir: deps.dataDir, migrations: MIGRATIONS, appVersion: deps.appVersion, now: deps.now, migrate: false, logs: deps.logs });
  const ulid = createUlids({ now: deps.now });
  const queue = createJobQueue({ store: createSqliteJobStore(db), now: deps.now, ulid });

  // Start-up cleanup, first step (ADR-0009): expired leases go back to queued once, or fail as poison.
  const recovered = await queue.recoverExpired('worker-start');
  log.info('worker.recovered', { count: recovered.length, jobs: recovered.map((j) => ({ id: j.id, state: j.state, attempt: j.attempt })) });

  const instanceId = ulid();
  const startedAt = deps.now();
  db.prepare(
    `INSERT INTO worker_heartbeat (instance_id, pid, started_at, beat_at, app_version, draining) VALUES (?, ?, ?, ?, ?, 0)
     ON CONFLICT(instance_id) DO UPDATE SET beat_at = excluded.beat_at`,
  ).run(instanceId, process.pid, startedAt, startedAt, deps.appVersion);
  const beat = db.prepare('UPDATE worker_heartbeat SET beat_at = ? WHERE instance_id = ?');
  const cancel = (deps.schedule ?? everyReal)(() => void beat.run(deps.now(), instanceId), deps.heartbeatMs ?? HEARTBEAT_MS);
  log.info('worker.started', { instanceId, pid: process.pid });

  return {
    recovered,
    async stop() {
      cancel();
      db.close();
      log.info('worker.stopped', { instanceId });
      return Promise.resolve();
    },
  };
}

export interface ServiceDeps {
  dataDir: string;
  /** The per-launch token; made here when not given. */
  token?: string;
  port: number;
  webRoot: string;
  now: () => number;
  logs: LoggerFactory;
}

export interface ServiceHandle {
  /** The URL with the launch token, as `prdash start` prints it. */
  url: string;
  stop(): Promise<void>;
}

export async function startService(deps: ServiceDeps): Promise<ServiceHandle> {
  const log = deps.logs.log('prdash:service:http');
  const token = deps.token ?? randomBytes(24).toString('base64url');
  const app = await buildApp({ token, webRoot: deps.webRoot });
  await app.listen({ host: LOOPBACK_HOST, port: deps.port });
  const { port } = app.server.address() as AddressInfo;
  const url = `http://${LOOPBACK_HOST}:${port}/?${TOKEN_PARAM}=${token}`;

  // Where this service is, for `prdash start` and `prdash open`. Owner-only: it holds the launch token.
  mkdirSync(runDir(deps.dataDir), { recursive: true });
  const info = serviceInfoPath(deps.dataDir);
  writeFileSync(info, JSON.stringify({ pid: process.pid, port, token, url, startedAt: deps.now() }), { mode: 0o600 });
  chmodSync(info, 0o600);
  log.info('service.listening', { port, pid: process.pid });

  return {
    url,
    async stop() {
      rmSync(info, { force: true });
      await app.close();
      log.info('service.stopped', { port });
    },
  };
}

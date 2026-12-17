import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Principal, Ulid } from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import {
  createCredentialsService, createKeychain, createRunTool, installAskpass, type CredentialsService,
} from './sections/credentials/index.js';
import { createSqliteCredentialStore, type Db } from './sections/storage/index.js';

/**
 * The credentials composition root (F12 T014): the one place that builds the service from the database, the machine's keychain,
 * the one spawn point and the app's own environment. The service process builds it to answer the credentials routes, and the
 * worker builds its own to read a token at each poll; neither holds a secret between calls (ADR-0005), so the two share nothing
 * but the database.
 */
export interface CredentialsWiring {
  /**
   * The app's own environment, passed by the binary that started the process. Only an allowlist of it (PATH, HOME, the proxy
   * variables, `SSH_AUTH_SOCK`) ever reaches a tool this section starts. Default: empty, so a library user or a test reads nothing
   * from the host.
   */
  env?: NodeJS.ProcessEnv;
  now: () => number;
  /** What `~/` becomes when a credential is added. Default: the user's home folder. */
  home?: string;
  platform?: NodeJS.Platform;
}

export interface CredentialsContext {
  db: Db;
  ulid: () => Ulid;
  principal: Principal;
  dataDir: string;
  logs: LoggerFactory;
}

/** Where the askpass helper for git over HTTPS is kept: the run folder, owner-only like the launch token. */
export const askpassDir = (dataDir: string): string => join(dataDir, 'run', 'askpass');

export function composeCredentials(wiring: CredentialsWiring, ctx: CredentialsContext): CredentialsService {
  const run = createRunTool({ env: wiring.env ?? {} });
  return createCredentialsService({
    store: createSqliteCredentialStore(ctx.db),
    ownerId: ctx.principal.id,
    keychain: createKeychain({ platform: wiring.platform ?? process.platform, run }),
    run,
    askpassPath: () => installAskpass(askpassDir(ctx.dataDir)),
    home: wiring.home ?? homedir(),
    now: wiring.now,
    ulid: ctx.ulid,
    log: ctx.logs.log('prdash:credentials:service'),
  });
}

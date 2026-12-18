import { createSourceCredentials } from '../sections/credentials/index.js';
import { composeCredentials } from '../credentials-wiring.js';
import type { ServiceContext, ServiceContribution } from './context.js';

/** The credentials service, built once per composition: every section that reads a token goes through it. */
export const credentialsOf = (ctx: ServiceContext) => ctx.once('credentials', () => composeCredentials(ctx.wiring, { db: ctx.db, ulid: ctx.ulid, principal: ctx.principal, dataDir: ctx.dataDir, logs: ctx.logs }));

/** What connectors and the sources service read a token through, at the moment of use (ADR-0005). */
export const sourceCredentialsOf = (ctx: ServiceContext) => ctx.once('sourceCredentials', () => createSourceCredentials(credentialsOf(ctx)));

export const credentials: ServiceContribution = (ctx) => ({ credentials: { service: credentialsOf(ctx) } });

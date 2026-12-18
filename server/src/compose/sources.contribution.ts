import { adoPlatform, createExclusions, createSourcesService, githubPlatform, SYNC_KEYS } from '../sections/sync/index.js';
import { createSqliteSourceIdentityStore } from '../sections/storage/index.js';
import { credentialsOf, sourceCredentialsOf } from './credentials.contribution.js';
import type { ServiceContribution } from './context.js';

export const sources: ServiceContribution = (ctx) => {
  const { db, now, principal, logs, settings, registry, connectors } = ctx;
  const sources = ctx.sources;
  const credentials = credentialsOf(ctx);
  const sourceCredentials = sourceCredentialsOf(ctx);
  const sourcesService = createSourcesService({
    stores: { sources, identities: createSqliteSourceIdentityStore({ db }) },
    unitOfWork: registry.forSection('sync'),
    connectors,
    platforms: [githubPlatform, adoPlatform],
    credentials: sourceCredentials,
    credentialTesting: credentials,
    excluded: async (scope) => (await settings.resolver.get<boolean>(SYNC_KEYS.excluded, scope, principal)).value,
    ownerId: principal.id,
    now,
    log: logs.log('prdash:sync:sources'),
  });
  return { sources: { sources: sourcesService, exclusions: createExclusions({ settings, principal, sources }) } };
};

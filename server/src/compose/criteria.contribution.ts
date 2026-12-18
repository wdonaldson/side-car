import type { ConnectorReads } from '@prdash/contracts';
import { createFactProviders } from '../fact-providers.js';
import { createCriteria, type Criteria } from '../sections/criteria/index.js';
import { createCriteriaMemo } from '../sections/facts/index.js';
import { GLOBAL } from '../sections/settings/index.js';
import { SYNC_DEFAULTS, SYNC_KEYS, belowReserve } from '../sections/sync/index.js';
import { credentialsOf, sourceCredentialsOf } from './credentials.contribution.js';
import { personOfLinks } from './directory.contribution.js';
import type { ServiceContext, ServiceContribution } from './context.js';

/** The criteria engine with the fact providers, built once per composition: the queue, Focus and the criteria routes share it. */
export const criteriaOf = (ctx: ServiceContext) =>
  ctx.once('criteria', () => {
    const { ulid, now, principal, sources, settings, registry, prs, connectors } = ctx;
    const credentials = credentialsOf(ctx);
    const sourceCredentials = sourceCredentialsOf(ctx);
    const personOf = personOfLinks(ctx);
    // The criteria engine with the fact providers of the sections built so far (F17 T040): the file facts and the content check, over the
    // cache through the exclusion filter, reading a manifest or CI blob through the source's own connector and the credentials section's
    // token source, inside the rate reserve the user kept. Reads are kept per source: the token is read at the moment of use, never held.
    const reads = new Map<string, { credentialId: string; reads: ConnectorReads }>();
    let reservePercent: number = SYNC_DEFAULTS.rateReservePercent;
    const blobReader = async (sourceId: string): Promise<ConnectorReads | undefined> => {
      reservePercent = (await settings.resolver.get<number>(SYNC_KEYS.rateReservePercent, GLOBAL, principal)).value;
      // Kept by the credential in force: replaced or removed in Settings, the next read builds new reads from the new one, never the old.
      const credential = await credentials.find(sourceId, 'api');
      if (credential === undefined) {
        reads.delete(sourceId);
        return undefined;
      }
      const had = reads.get(sourceId);
      if (had !== undefined && had.credentialId === credential.id) return had.reads;
      const source = (await sources.list(principal.id)).find((s) => s.id === sourceId);
      const connector = source === undefined ? undefined : connectors.list().find((c) => c.platform === source.platform);
      if (source === undefined || connector === undefined) return undefined;
      const ref = { sourceId, baseUrl: source.baseUrl, edition: source.edition };
      const tokens = await sourceCredentials.tokenSource(ref);
      if (tokens === undefined) return undefined;
      const made = connector.create(ref, tokens).reads;
      reads.set(sourceId, { credentialId: credential.id, reads: made });
      return made;
    };
    // `facts.provenance` reads the criteria service, which is built with the providers: it is looked up when a PR is read, not when composed.
    const criteriaRef: { current?: Criteria } = {};
    // Kept briefly and let go when a criterion changes: Focus and the queue judge many PRs, each of which asks for the criteria in force.
    const criteriaMemo = createCriteriaMemo({ source: async (scope, who) => (await criteriaRef.current?.service.list(scope, who))?.map((r) => r.criterion) ?? [] });
    const providers = createFactProviders({ prs, blobReader, belowReserve: (budget) => belowReserve(budget, reservePercent), criteria: criteriaMemo.list, personOf });
    // What the criteria in force were when the queue last read a PR's facts: a change lets the kept answers go (F04 T014).
    let criteriaVersion = 0;
    const criteria = createCriteria({
      unitOfWork: registry.unitOfWork(),
      resolver: settings.resolver,
      ids: { ulid },
      clock: { now },
      principal,
      providers,
      onChange: () => {
        criteriaMemo.clear();
        criteriaVersion += 1;
      },
    });
    criteriaRef.current = criteria;
    return { criteria, criteriaMemo, personOf, version: () => criteriaVersion };
  });

export const criteriaContribution: ServiceContribution = (ctx) => {
  const { criteria } = criteriaOf(ctx);
  return { engine: criteria.engine, criteria: criteria.handlers };
};

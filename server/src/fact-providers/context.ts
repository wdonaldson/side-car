import type { AccountRef, Criterion, FactProvider, Principal, ScopeRef } from '@prdash/contracts';
import { createManifestBlobs, type ManifestBlobs, type ManifestBlobsDeps } from '../sections/facts/index.js';
import type { PrCache } from '../sections/sync/index.js';

/**
 * What a fact provider is built from, and the shape of its registration (ADR-0013, ADR-0014, ADR-0025). They need the PR cache and
 * the connectors' reads, which exist only once a service or a worker is composed, so the composition root passes them in.
 */
export interface FactProviderDeps {
  prs: Pick<PrCache, 'get'>;
  /** The reads of a source's connector, for the content check's blobs; nothing when the source has none now. */
  blobReader: ManifestBlobsDeps['reader'];
  /** Sync's rate-reserve rule with the `sync.rateReservePercent` setting read when asked. */
  belowReserve: ManifestBlobsDeps['belowReserve'];
  /** The criteria in force at a scope for a person: the detectors of `facts.provenance` and `facts.risk` are read from them when asked, so a rule change shows on the next read. */
  criteria: (scope: ScopeRef, who: Principal) => Promise<readonly Criterion[]>;
  /** The directory person an account is linked to, when it is: the accountable human is then that person, not the platform account. */
  personOf?: (sourceId: string, account: AccountRef) => Promise<string | undefined>;
}

/** The deps plus what providers share, built once per `createFactProviders` call. */
export interface FactProviderContext extends FactProviderDeps {
  /** The content check's manifest blobs, shared by every provider that reads them. */
  blobs: ManifestBlobs;
}

/** One provider's registration: a `<name>.provider.ts` file in this folder exports one, and the generated `index.ts` lists them. */
export type FactProviderRegistration = (ctx: FactProviderContext) => FactProvider;

export function createFactProviderContext(deps: FactProviderDeps): FactProviderContext {
  return { ...deps, blobs: createManifestBlobs({ prs: deps.prs, reader: deps.blobReader, belowReserve: deps.belowReserve }) };
}

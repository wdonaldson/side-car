import type { AccountRef, Criterion, FactProvider, Principal, ScopeRef } from '@prdash/contracts';
import { createContentFactProvider, createFileFactProvider, createManifestBlobs, createPrFactProvider, createProvenanceFactProvider, createReadinessFactProvider, createRiskFactProvider, type ManifestBlobsDeps } from './sections/facts/index.js';
import type { PrCache } from './sections/sync/index.js';

/**
 * The fact providers of the built-in sections, one line each (ADR-0013, ADR-0014). The criteria engine registers what this returns;
 * a provider of a section not built yet is added here when it is. They need the PR cache and the connectors' reads, which exist only
 * once a service or a worker is composed, so the composition root calls this with them instead of it being a constant.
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

export function createFactProviders(deps: FactProviderDeps): FactProvider[] {
  const blobs = createManifestBlobs({ prs: deps.prs, reader: deps.blobReader, belowReserve: deps.belowReserve });
  const personOf = deps.personOf === undefined ? {} : { personOf: deps.personOf };
  return [
    createPrFactProvider({ prs: deps.prs }),
    createProvenanceFactProvider({ prs: deps.prs, criteria: deps.criteria, ...personOf }),
    createRiskFactProvider({ prs: deps.prs, criteria: deps.criteria }),
    createFileFactProvider({ prs: deps.prs }),
    createContentFactProvider({ prs: deps.prs, blobs }),
    createReadinessFactProvider({ prs: deps.prs }),
  ];
}

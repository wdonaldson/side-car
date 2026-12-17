// What sync asks of credentials (F12 T013): the token source for a source, and optionally for the credential the user picked
// when adding it. The shape is sync's `SourceCredentials` port, written out here because `credentials` is below `sync` and may not
// import it; the types line up, and the composition root hands this to sync.

import type { SourceRef, TokenSource } from '@prdash/contracts';
import type { CredentialsService } from './service.js';

export interface SourceTokenSources {
  tokenSource(src: Pick<SourceRef, 'sourceId'>, credentialRef?: string): Promise<TokenSource | undefined>;
}

/**
 * The `api` credential a source reads with: the one set up for the source itself (its id is the scope key), which is what a
 * running poll asks for. When the add flow names one the user picked, it is accepted only if it is that same credential: an `api`
 * credential scoped to this source. Otherwise the add would succeed and every later poll would find none, and a token set up for one
 * host could be sent to another. Source ids come from the address, so a credential can be created before the source.
 * Nothing is remembered between calls, so a credential added, replaced or removed is seen by the next poll with nothing to
 * invalidate. `undefined` means none is set up; the caller turns that into "add one in Settings".
 */
export function createSourceCredentials(service: CredentialsService): SourceTokenSources {
  return {
    async tokenSource(src, credentialRef) {
      const own = await service.find(src.sourceId, 'api');
      if (own === undefined) return undefined;
      if (credentialRef !== undefined && credentialRef !== own.id) return undefined;
      return service.tokenSource(own.id);
    },
  };
}

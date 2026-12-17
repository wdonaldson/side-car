// What sync asks of credentials (F12 T013): the token source for a source, and optionally for the credential the user picked
// when adding it. The shape is sync's `SourceCredentials` port, written out here because `credentials` is below `sync` and may not
// import it; the types line up, and the composition root hands this to sync.

import type { SourceRef, TokenSource } from '@prdash/contracts';
import type { CredentialsService } from './service.js';

export interface SourceTokenSources {
  tokenSource(src: Pick<SourceRef, 'sourceId'>, credentialRef?: string): Promise<TokenSource | undefined>;
}

/**
 * The `api` credential a source reads with:
 * - the one the user picked when adding the source, when a reference is given (it must exist and be for the API); otherwise
 * - the one set up for the source itself (its id is the scope key), which is what a running poll asks for.
 * Nothing is remembered between calls, so a credential added, replaced or removed is seen by the next poll with nothing to
 * invalidate. `undefined` means none is set up; the caller turns that into "add one in Settings".
 */
export function createSourceCredentials(service: CredentialsService): SourceTokenSources {
  return {
    async tokenSource(src, credentialRef) {
      const picked = credentialRef === undefined ? await service.find(src.sourceId, 'api') : (await service.get(credentialRef))?.credential;
      return picked === undefined || picked.purpose !== 'api' ? undefined : service.tokenSource(picked.id);
    },
  };
}

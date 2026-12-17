import type { FactDefinition, FactProvider, PrKey } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { factDefinition } from '../../criteria/index.js';
import type { PrCache } from '../../sync/index.js';
import type { ManifestBlobs } from '../adapters/manifest-blobs.js';
import { checkContent, type ContentCheck } from '../domain/content-check.js';
import { currentFiles } from '../domain/current-files.js';

// The `content.*` facts (F17 T014, AC-F17-2.1, AC-F17-4.1): the content check of a PR, over the files sync cached and the blobs T013
// read. `content.ciConfigChanged` comes from the paths alone and is always known for a cached PR; the others read `unknown` when a blob
// could not be read or a manifest's format is not one the check understands. No AI is consulted anywhere in this section.

export const CONTENT_PROVIDER_ID = 'facts.content';

export interface ContentDeps {
  prs: Pick<PrCache, 'get'>;
  blobs: Pick<ManifestBlobs, 'read'>;
}

/** The content check of one PR, or nothing when the PR is not cached. Also what the reason on a card reads (T025). */
export interface ContentChecks {
  check(prKey: PrKey): Promise<ContentCheck | undefined>;
}

export function createContentChecks(deps: ContentDeps): ContentChecks {
  return {
    async check(prKey) {
      const cached = await deps.prs.get(prKey);
      if (cached === undefined) return undefined;
      const blobs = await deps.blobs.read(prKey);
      if (blobs === undefined) return undefined;
      return checkContent(currentFiles(cached.detail), blobs);
    },
  };
}

const defs = (...ids: string[]): FactDefinition[] =>
  ids.map((id) => {
    const d = factDefinition(id);
    if (d === undefined) throw new Error(`the fact catalogue does not define "${id}"`);
    return d;
  });

export function createContentFactProvider(deps: ContentDeps): FactProvider {
  const checks = createContentChecks(deps);
  return {
    id: CONTENT_PROVIDER_ID,
    contract: 'fact-provider',
    contractVersion: EXTENSION_CONTRACT_VERSION,
    facts: defs('content.newInstallScripts', 'content.newDependencies', 'content.ciConfigChanged', 'content.flags'),
    async provide(pr: PrKey, _principal, into) {
      const c = await checks.check(pr);
      if (c === undefined) return;
      into.set('content.newInstallScripts', c.newInstallScripts);
      into.set('content.newDependencies', c.newDependencies);
      into.set('content.ciConfigChanged', c.ciConfigChanged);
      into.set('content.flags', c.codes);
    },
  };
}

import type { FactDefinition, FactProvider, PrKey } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { factDefinition } from '../../criteria/index.js';
import type { PrCache } from '../../sync/index.js';
import { currentFiles } from '../domain/current-files.js';
import { fileKind } from '../domain/file-kind.js';

// The `files`, `file.path` and `file.kind` facts (F17 T012, AC-F17-2.1), read from sync's cached `changed_file` rows. The generic
// snapshot builder is F04's; this is the part the fast path and the content check need. `files` is one record per changed path of
// the PR's current head (two for a renamed file: where it is now and where it was), keyed by the per-file fact ids, which is what `anyFile`, `allFiles` and `noFile` read. A PR the cache
// does not hold gives no `files`, so the facts read `unknown`, never "no files".

export const FILE_PROVIDER_ID = 'facts.files';

export interface FileFactsDeps {
  prs: Pick<PrCache, 'get'>;
}

const defs = (...ids: string[]): FactDefinition[] =>
  ids.map((id) => {
    const d = factDefinition(id);
    if (d === undefined) throw new Error(`the fact catalogue does not define "${id}"`);
    return d;
  });

export function createFileFactProvider(deps: FileFactsDeps): FactProvider {
  return {
    id: FILE_PROVIDER_ID,
    contract: 'fact-provider',
    contractVersion: EXTENSION_CONTRACT_VERSION,
    facts: defs('files', 'file.path', 'file.kind'),
    async provide(pr: PrKey, _principal, into) {
      const cached = await deps.prs.get(pr);
      if (cached === undefined) return;
      // A renamed or moved file is judged by both paths, the new one and the one it left (spec: Edge Cases, AC-F04-3.1): a file moved out of `src/auth/` is still a change to it.
      const records = currentFiles(cached.detail).flatMap((f) => [
        { 'file.path': f.path, 'file.kind': fileKind(f.path) },
        ...(f.oldPath === undefined || f.oldPath === f.path ? [] : [{ 'file.path': f.oldPath, 'file.kind': fileKind(f.oldPath) }]),
      ]);
      into.set('files', records);
    },
  };
}

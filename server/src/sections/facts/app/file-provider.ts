import type { FactDefinition, FactProvider, PrKey } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { factDefinition } from '../../criteria/index.js';
import type { PrCache } from '../../sync/index.js';
import { fileKind } from '../domain/file-kind.js';

// The `files`, `file.path` and `file.kind` facts (F17 T012, AC-F17-2.1), read from sync's cached `changed_file` rows. The generic
// snapshot builder is F04's; this is the part the fast path and the content check need. `files` is one record per changed path of
// the PR's current head, keyed by the per-file fact ids, which is what `anyFile`, `allFiles` and `noFile` read. A PR the cache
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
      const { files, revisions } = cached.detail;
      // Only the files of the revision the PR is at now (the one pushed last; a commit on GitHub, an iteration on Azure DevOps): an earlier
      // revision's files are history, not the change under review. A PR whose files carry no revision we know shows them all.
      const latest = revisions.reduce<(typeof revisions)[number] | undefined>((a, r) => (a === undefined || r.pushedAt >= a.pushedAt ? r : a), undefined)?.revisionId;
      const current = latest === undefined ? files : files.filter((f) => f.revisionId === latest);
      const records = (current.length > 0 ? current : files).map((f) => ({ 'file.path': f.path, 'file.kind': fileKind(f.path) }));
      into.set('files', records);
    },
  };
}

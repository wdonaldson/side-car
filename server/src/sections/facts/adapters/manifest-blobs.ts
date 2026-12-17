import type { BudgetSnapshot, ChangedPath, ConnectorReads, PrKey } from '@prdash/contracts';
import type { PrCache } from '../../sync/index.js';
import { MAX_BLOB_BYTES, planBlobs, type BlobKind, type PlannedFile } from '../domain/blob-plan.js';
import { currentFiles } from '../domain/current-files.js';

// The blobs the content check reads (F17 T013, AC-F17-4.1): the manifests, lockfiles and CI configuration a PR changes, at its head
// commit and (manifests and CI config) at its base, through the connector's `getFileContent`. Nothing else is fetched.
//
//   once per head commit  the answer for a PR at a head is kept; a new push is a new head. An answer that stopped early (the
//                         budget, a rate limit, a failure) is not kept, so the next read tries the rest.
//   inside the budget     before each request the source's rate budget is asked (deps.belowReserve), and the read stops, leaving what is not read
//                         `unknown`, when what is left is under the share the user kept for their own tools. A rate-limited reply stops it too.
//   never false           a blob that could not be read says why (`unknown`), and is never `absent`. `absent` means the platform
//                         answered "no such file" (a new file has no base), `skipped` that nothing needed reading.
//
// The content is text held in memory for the check; it is not stored, logged or sent anywhere. The base is read at the PR's base
// branch as it is now, not at the merge base: the contract has no base commit, and the check only asks what the head adds.

export type BlobUnknown = 'budget' | 'rate-limited' | 'failed' | 'too-large' | 'too-many' | 'binary';
export type Blob =
  | { state: 'text'; text: string }
  | { state: 'absent' }
  | { state: 'skipped' }
  | { state: 'unknown'; reason: BlobUnknown };

export interface BlobFile {
  path: string;
  kind: BlobKind;
  status: ChangedPath['status'];
  head: Blob;
  base: Blob;
}

export interface PrBlobs {
  prKey: PrKey;
  headSha: string;
  /** Every blob that was wanted was read (or is known absent). False when any is `unknown`. */
  complete: boolean;
  /** Why the read stopped early, when it did. */
  stopped?: 'budget' | 'rate-limited' | 'failed';
  files: BlobFile[];
}

export interface BlobReader {
  getFileContent: ConnectorReads['getFileContent'];
  rateBudget: ConnectorReads['rateBudget'];
}

export interface ManifestBlobsDeps {
  prs: Pick<PrCache, 'get'>;
  /** The connector of a source, or nothing when the source has none now (removed, or its credential is gone). */
  reader: (sourceId: string) => BlobReader | undefined;
  /**
   * True when what the platform has left is under the share the user kept for their own tools (`sync.rateReservePercent`): sync's
   * `belowReserve` with the setting read when asked. The composition root builds it, so this section does not know the setting.
   */
  belowReserve: (budget: BudgetSnapshot) => boolean;
  /** How many answers to keep. */
  keep?: number;
}

export interface ManifestBlobs {
  /** The blobs of a PR at its current head, or nothing when the PR is not cached. */
  read(prKey: PrKey): Promise<PrBlobs | undefined>;
}

const decoder = new TextDecoder('utf-8', { fatal: true });
const codeOf = (e: unknown): string | undefined => (typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : undefined);

export function createManifestBlobs(deps: ManifestBlobsDeps): ManifestBlobs {
  const keep = deps.keep ?? 256;
  const answers = new Map<string, Promise<PrBlobs>>();

  async function load(prKey: PrKey, sourceId: string, repo: string, headSha: string, baseRef: string, files: readonly ChangedPath[]): Promise<PrBlobs> {
    const { read, skipped } = planBlobs(files);
    const reader = deps.reader(sourceId);
    let stopped: PrBlobs['stopped'];
    const unknownAll = (f: PlannedFile, reason: BlobUnknown): BlobFile => ({
      path: f.path, kind: f.kind, status: f.status,
      head: f.wantHead ? { state: 'unknown', reason } : { state: 'skipped' },
      base: f.wantBase ? { state: 'unknown', reason } : { state: 'skipped' },
    });

    const fetchOne = async (path: string, ref: string, missing: Blob): Promise<Blob> => {
      if (stopped !== undefined) return { state: 'unknown', reason: stopped };
      if (reader === undefined) { stopped = 'failed'; return { state: 'unknown', reason: 'failed' }; }
      if (deps.belowReserve(reader.rateBudget())) { stopped = 'budget'; return { state: 'unknown', reason: 'budget' }; }
      let bytes: Uint8Array;
      try {
        bytes = await reader.getFileContent(repo, ref, path);
      } catch (e) {
        const code = codeOf(e);
        if (code === 'not-found') return missing;
        stopped = code === 'rate-limited' ? 'rate-limited' : 'failed';
        return { state: 'unknown', reason: stopped };
      }
      if (bytes.byteLength > MAX_BLOB_BYTES) return { state: 'unknown', reason: 'too-large' };
      if (bytes.includes(0)) return { state: 'unknown', reason: 'binary' };
      try {
        return { state: 'text', text: decoder.decode(bytes) };
      } catch {
        return { state: 'unknown', reason: 'binary' };
      }
    };

    const out: BlobFile[] = [];
    for (const f of read) {
      const head: Blob = f.wantHead ? await fetchOne(f.path, headSha, { state: 'unknown', reason: 'failed' }) : { state: 'skipped' };
      // A file added by the PR has no base to read; a modified one whose base the platform cannot find has none either.
      const base: Blob = f.wantBase ? await fetchOne(f.basePath, baseRef, { state: 'absent' }) : f.status === 'added' && f.kind !== 'lockfile' ? { state: 'absent' } : { state: 'skipped' };
      out.push({ path: f.path, kind: f.kind, status: f.status, head, base });
    }
    for (const f of skipped) out.push(unknownAll(f, 'too-many'));

    const unknown = (b: Blob): boolean => b.state === 'unknown';
    return { prKey, headSha, complete: !out.some((f) => unknown(f.head) || unknown(f.base)), ...(stopped === undefined ? {} : { stopped }), files: out };
  }

  return {
    async read(prKey) {
      const cached = await deps.prs.get(prKey);
      if (cached === undefined) return undefined;
      const { detail, sourceId } = cached;
      const key = `${detail.prKey}@${detail.headSha}`;
      const known = answers.get(key);
      if (known !== undefined) return known;
      const pending = load(detail.prKey, sourceId, detail.repo, detail.headSha, detail.baseRef, currentFiles(detail));
      answers.set(key, pending);
      while (answers.size > keep) {
        const oldest = answers.keys().next();
        if (oldest.done === true) break;
        answers.delete(oldest.value);
      }
      const result = await pending;
      // An answer that stopped early is not the answer for this head: let the next read try again.
      if (result.stopped !== undefined) answers.delete(key);
      return result;
    },
  };
}

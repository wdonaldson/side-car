import type { ChangedPath } from '@prdash/contracts';
import { fileKind } from './file-kind.js';

// What the content check may read of a PR (F17 T013, AC-F17-4.1), decided from the changed paths alone. The only files whose
// content is ever fetched are manifests, lockfiles and CI configuration; nothing else about a PR's code leaves the platform.

export type BlobKind = 'manifest' | 'lockfile' | 'ci-config';
export const BLOB_KINDS: readonly BlobKind[] = ['manifest', 'lockfile', 'ci-config'];

/** Most files read for one PR; the rest are reported `too-many`, never read. */
export const MAX_BLOB_FILES = 12;
/** A file bigger than this is not kept (a lockfile of a large repository can be megabytes): its facts read `unknown`. */
export const MAX_BLOB_BYTES = 256 * 1024;

export interface PlannedFile {
  path: string;
  kind: BlobKind;
  status: ChangedPath['status'];
  /** The path the file had before the PR, when it was renamed. */
  basePath: string;
  /** Read it at the PR's head commit. False for a removed file. */
  wantHead: boolean;
  /** Read it at the PR's base: only a manifest or a CI config that existed before can be compared. A lockfile is read at the head only. */
  wantBase: boolean;
}

const PRIORITY: Record<BlobKind, number> = { 'ci-config': 0, manifest: 1, lockfile: 2 };
const isBlobKind = (k: string): k is BlobKind => (BLOB_KINDS as readonly string[]).includes(k);

/** The files to read, most telling first (CI configuration, then manifests, then lockfiles), and how many did not fit. */
export function planBlobs(files: readonly ChangedPath[]): { read: PlannedFile[]; skipped: PlannedFile[] } {
  const planned: PlannedFile[] = [];
  for (const f of files) {
    const kind = fileKind(f.path);
    if (!isBlobKind(kind)) continue;
    planned.push({
      path: f.path,
      kind,
      status: f.status,
      basePath: f.oldPath ?? f.path,
      wantHead: f.status !== 'removed',
      wantBase: kind !== 'lockfile' && (f.status === 'modified' || f.status === 'renamed' || f.status === 'copied'),
    });
  }
  planned.sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind] || a.path.localeCompare(b.path));
  return { read: planned.slice(0, MAX_BLOB_FILES), skipped: planned.slice(MAX_BLOB_FILES) };
}

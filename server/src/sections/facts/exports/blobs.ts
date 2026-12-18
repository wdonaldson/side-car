// The public surface of `facts` for blobs (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { BLOB_KINDS, MAX_BLOB_BYTES, MAX_BLOB_FILES, planBlobs } from '../domain/blob-plan.js';
export type { BlobKind, PlannedFile } from '../domain/blob-plan.js';
export { currentFiles } from '../domain/current-files.js';
export { createManifestBlobs } from '../adapters/manifest-blobs.js';
export type { Blob, BlobFile, BlobReader, BlobUnknown, ManifestBlobs, ManifestBlobsDeps, PrBlobs } from '../adapters/manifest-blobs.js';

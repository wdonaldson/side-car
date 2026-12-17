// Public surface of `facts` (tier 4). Built up one feature at a time; today the file facts the criteria need (F17 T012).
export { FILE_KINDS, fileKind } from './domain/file-kind.js';
export type { FileKind } from './domain/file-kind.js';
export { FILE_PROVIDER_ID, createFileFactProvider } from './app/file-provider.js';
export type { FileFactsDeps } from './app/file-provider.js';
export { BLOB_KINDS, MAX_BLOB_BYTES, MAX_BLOB_FILES, planBlobs } from './domain/blob-plan.js';
export type { BlobKind, PlannedFile } from './domain/blob-plan.js';
export { currentFiles } from './domain/current-files.js';
export { createManifestBlobs } from './adapters/manifest-blobs.js';
export type { Blob, BlobFile, BlobReader, BlobUnknown, ManifestBlobs, ManifestBlobsDeps, PrBlobs } from './adapters/manifest-blobs.js';
export { FLAG_CODES, checkContent } from './domain/content-check.js';
export type { ContentCheck, ContentFlag, FlagCode, Known } from './domain/content-check.js';
export { CONTENT_PROVIDER_ID, createContentChecks, createContentFactProvider } from './app/content-provider.js';
export type { ContentChecks, ContentDeps } from './app/content-provider.js';
export { MAX_PATH_LENGTH, MAX_PATTERN_LENGTH, matchOwnership } from './domain/ownership.js';
export type { OwnedFile, OwnershipMe, OwnershipResult } from './domain/ownership.js';
export { readinessOf, UNKNOWN_CAUSE_TEXT } from './domain/readiness.js';
export type { LineId, LineState, Readiness, ReadinessCheck, ReadinessContext, ReadinessLine, ReadinessReviewer, UnknownCause } from './domain/readiness.js';

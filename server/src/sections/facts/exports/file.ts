// The public surface of `facts` for file (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { FILE_KINDS, fileKind } from '../domain/file-kind.js';
export type { FileKind } from '../domain/file-kind.js';
export { FILE_PROVIDER_ID, createFileFactProvider } from '../app/file-provider.js';
export type { FileFactsDeps } from '../app/file-provider.js';

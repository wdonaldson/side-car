// Public surface of `facts` (tier 4). Built up one feature at a time; today the file facts the criteria need (F17 T012).
export { FILE_KINDS, fileKind } from './domain/file-kind.js';
export type { FileKind } from './domain/file-kind.js';
export { FILE_PROVIDER_ID, createFileFactProvider } from './app/file-provider.js';
export type { FileFactsDeps } from './app/file-provider.js';

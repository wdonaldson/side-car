// The public surface of `facts` for content (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { FLAG_CODES, checkContent } from '../domain/content-check.js';
export type { ContentCheck, ContentFlag, FlagCode, Known } from '../domain/content-check.js';
export { CONTENT_PROVIDER_ID, createContentChecks, createContentFactProvider } from '../app/content-provider.js';
export type { ContentChecks, ContentDeps } from '../app/content-provider.js';

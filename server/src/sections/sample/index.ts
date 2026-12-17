// Public surface of `sample` (tier 7, ADR-0024). Sample data: a second, in-memory database seeded from a committed pack of made-up PRs,
// served read-only under `/sample` with the real read services built over it. The section holds no table and writes nothing; the
// mocks are never imported here (the pack is built from them by `scripts/build-sample-pack.ts`).
export const SAMPLE_NAMESPACE = 'prdash:sample';
export { SAMPLE_PREFIX, SAMPLE_ROUTES, NOT_SAMPLED, registerSample } from './api/register.js';
export type { SampleDeps } from './api/register.js';
export { loadPack, SAMPLE_PACK_FILE } from './adapters/load-pack.js';
export { buildWorld } from './adapters/world.js';
export type { SampleWorld } from './adapters/world.js';
export { EXCLUDED_TABLES, PACK_TABLES, SAMPLE_PRINCIPAL } from './domain/pack.js';
export type { SamplePack } from './domain/pack.js';

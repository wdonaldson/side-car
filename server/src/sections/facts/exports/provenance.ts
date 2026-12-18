// The public surface of `facts` for provenance (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { resolveAccountableHuman, resolveAuthorType } from '../domain/provenance.js';
export type { AccountableHuman, AccountableHumanInput, AuthorType, AuthorTypeResult, DetectorResult } from '../domain/provenance.js';
export { PROVENANCE_PROVIDER_ID, createProvenanceFactProvider } from '../app/provenance-provider.js';
export type { ProvenanceDeps } from '../app/provenance-provider.js';

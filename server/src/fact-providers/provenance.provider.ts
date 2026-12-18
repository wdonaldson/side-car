import { createProvenanceFactProvider } from '../sections/facts/index.js';
import type { FactProviderRegistration } from './context.js';

export const provenanceProvider: FactProviderRegistration = (ctx) => createProvenanceFactProvider({ prs: ctx.prs, criteria: ctx.criteria, ...(ctx.personOf === undefined ? {} : { personOf: ctx.personOf }) });

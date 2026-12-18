import { createRiskFactProvider } from '../sections/facts/index.js';
import type { FactProviderRegistration } from './context.js';

export const riskProvider: FactProviderRegistration = (ctx) => createRiskFactProvider({ prs: ctx.prs, criteria: ctx.criteria });

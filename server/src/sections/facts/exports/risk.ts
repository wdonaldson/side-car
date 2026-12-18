// The public surface of `facts` for risk (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { RISK_TIERS, firstPath, resolveRisk } from '../domain/risk.js';
export type { RiskResult, RiskRuleResult, RiskTier } from '../domain/risk.js';
export { RISK_PROVIDER_ID, createRiskFactProvider } from '../app/risk-provider.js';
export type { RiskDeps } from '../app/risk-provider.js';

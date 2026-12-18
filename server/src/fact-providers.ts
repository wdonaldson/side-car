import type { FactProvider } from '@prdash/contracts';
import { createFactProviderContext, type FactProviderDeps } from './fact-providers/context.js';
import { PROVIDERS } from './fact-providers/index.js';

export type { FactProviderContext, FactProviderDeps, FactProviderRegistration } from './fact-providers/context.js';

/**
 * The fact providers of the built-in sections (ADR-0013, ADR-0014, ADR-0025). Each is registered by its own file in `fact-providers/`
 * (`<name>.provider.ts`) and listed by the generated `fact-providers/index.ts`, so a new provider is a new file, not an edit here.
 * The criteria engine registers what this returns.
 */
export function createFactProviders(deps: FactProviderDeps): FactProvider[] {
  const ctx = createFactProviderContext(deps);
  return PROVIDERS.map((register) => register(ctx));
}

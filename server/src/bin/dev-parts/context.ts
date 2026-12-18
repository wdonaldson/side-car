import type { AppOptions } from '../../app.js';
import type { DevSources } from '../dev-sources.js';

/**
 * What every part of the development server starts from (ADR-0008, ADR-0025): the environment, the port and token, and the sources built
 * over the in-memory database and the mock platforms. A part builds what it owns from this, and what others share (the fixture queue
 * port, the draft switch) it builds once with `once`, asked for by importing the owner's accessor.
 */
export interface DevContext {
  env: NodeJS.ProcessEnv;
  port: number;
  token: string;
  sources: DevSources;
  /** Builds a shared part the first time it is asked for, and gives the same one after. */
  once<T>(key: string, make: () => T): T;
}

/** What one section adds to the development server's app. `dev.ts` merges every part (`dev-parts/index.ts`, generated). */
export type DevContribution = (ctx: DevContext) => Partial<AppOptions> | Promise<Partial<AppOptions>>;

export function createDevContext(parts: Omit<DevContext, 'once'>): DevContext {
  const kept = new Map<string, unknown>();
  return {
    ...parts,
    once: <T,>(key: string, make: () => T): T => {
      if (!kept.has(key)) kept.set(key, make());
      return kept.get(key) as T;
    },
  };
}

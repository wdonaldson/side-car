/**
 * The single wiring file for extension points (ADR-0013): every built-in connector, engine and
 * so on is registered here, with one line. No auto-discovery, no loading from outside the repo.
 * Registries are empty until the first implementation lands, except the mock engine in dev and tests.
 */
import {
  REVIEW_ENGINE_CONTRACT_VERSION,
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ReviewEngine,
  type SourceConnector,
} from '@prdash/contracts';
import { createRegistry } from '@prdash/core';

export type Env = Readonly<Record<string, string | undefined>>;

export async function createRegistrations(env: Env) {
  const connectors = createRegistry<SourceConnector>({
    contract: 'source-connector',
    hostVersion: SOURCE_CONNECTOR_CONTRACT_VERSION,
  });
  const engines = createRegistry<ReviewEngine>({
    contract: 'review-engine',
    hostVersion: REVIEW_ENGINE_CONTRACT_VERSION,
  });

  // connectors.register(githubConnector);

  // The mock engine is for development and tests only: it is imported, and registered, only when asked for.
  const choice = env['PRDASH_ENGINE'];
  if (choice === 'mock') {
    const { createMockEngine } = await import('@prdash/mock-engine');
    engines.register(createMockEngine());
  } else if (choice !== undefined && choice !== '') {
    throw new Error(`PRDASH_ENGINE must be "mock" or unset, not "${choice}".`);
  }

  return { connectors, engines };
}

export const { connectors, engines } = await createRegistrations(process.env);

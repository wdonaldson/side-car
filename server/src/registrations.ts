/**
 * The single wiring file for extension points (ADR-0013): every built-in connector, engine and
 * so on is registered here, with a static import and one line. No auto-discovery, no loading
 * from outside the repo. Registries are empty until the first implementation lands.
 */
import {
  REVIEW_ENGINE_CONTRACT_VERSION,
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ReviewEngine,
  type SourceConnector,
} from '@prdash/contracts';
import { createRegistry } from '@prdash/core';

export const connectors = createRegistry<SourceConnector>({
  contract: 'source-connector',
  hostVersion: SOURCE_CONNECTOR_CONTRACT_VERSION,
});

export const engines = createRegistry<ReviewEngine>({
  contract: 'review-engine',
  hostVersion: REVIEW_ENGINE_CONTRACT_VERSION,
});

// connectors.register(githubConnector);

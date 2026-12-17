/**
 * The single wiring file for extension points (ADR-0013): every built-in connector, engine and
 * so on is registered here, with one line. No auto-discovery, no loading from outside the repo.
 * The built-in connectors (GitHub, Azure DevOps) are always registered; the mock engine only in dev and tests.
 */
import {
  REVIEW_ENGINE_CONTRACT_VERSION,
  type Extension,
  type FactProvider,
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ReviewEngine,
  type SourceConnector,
} from '@prdash/contracts';
import { createRegistry, type Registry } from '@prdash/core';
import { createAdoConnector, createGithubConnector, createNetworkFetch, networkFromEnv } from './sections/connectors/index.js';
import { registerActivitySettings, registerHistorySettings } from './sections/activity/index.js';
import { loadBuiltinPack, registerCriteriaSettings } from './sections/criteria/index.js';
import { registerAgentRunnerSettings } from './sections/agent-runner/index.js';
import { registerServiceSettings } from './sections/service/settings.js';
import { registerRankingSettings } from './sections/ranking/index.js';
import { registerSyncSettings, type PrCache } from './sections/sync/index.js';
import { createContentFactProvider, createFileFactProvider, createManifestBlobs, type ManifestBlobsDeps } from './sections/facts/index.js';
import { createSettingsRegistry, detectEnvironment, registerExtension, registerTimeSettings } from './sections/settings/index.js';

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

  // The settings keys: the core ones, and the ones each extension brings. Register an extension with `add`, never with
  // `register`, so its keys are added with it (a key outside the extension's own namespace is refused).
  const settingKeys = createSettingsRegistry();
  registerTimeSettings(settingKeys, detectEnvironment());
  registerAgentRunnerSettings(settingKeys);
  registerActivitySettings(settingKeys);
  registerHistorySettings(settingKeys);
  registerServiceSettings(settingKeys);
  registerSyncSettings(settingKeys);
  registerRankingSettings(settingKeys);
  // The built-in criteria are the default of the `criteria.items` setting; an invalid built-in pack stops the start, listing why.
  registerCriteriaSettings(settingKeys, loadBuiltinPack());
  const add = <T extends Extension>(registry: Registry<T>, ext: T): void => registerExtension(registry, settingKeys, ext);

  // The connectors are built without a log destination: they log nothing until a bin passes one (their errors reach the poll's own log).
  // Behind a company network: an HTTPS proxy and a custom CA bundle from the environment, one dispatcher for both connectors. A proxy
  // that is not a URL, or a CA bundle that cannot be read, stops the start with a message that names it.
  const { fetch: networkFetch } = createNetworkFetch(networkFromEnv(env));
  add(connectors, createGithubConnector({ fetch: networkFetch }));
  add(connectors, createAdoConnector({ fetch: networkFetch }));

  // The mock engine is for development and tests only: it is imported, and registered, only when asked for.
  const choice = env['PRDASH_ENGINE'];
  if (choice === 'mock') {
    const { createMockEngine } = await import('@prdash/mock-engine');
    add(engines, createMockEngine());
  } else if (choice !== undefined && choice !== '') {
    throw new Error(`PRDASH_ENGINE must be "mock" or unset, not "${choice}".`);
  }

  return { connectors, engines, settingKeys };
}

/**
 * The fact providers of the built-in sections, one line each (ADR-0013, ADR-0014). The criteria engine registers what this returns;
 * a provider of a section not built yet is added here when it is. They need the PR cache and the connectors' reads, which exist only
 * once a service or a worker is composed, so the composition root calls this with them instead of it being a constant.
 */
export interface FactProviderDeps {
  prs: Pick<PrCache, 'get'>;
  /** The reads of a source's connector, for the content check's blobs; nothing when the source has none now. */
  blobReader: ManifestBlobsDeps['reader'];
  /** Sync's rate-reserve rule with the `sync.rateReservePercent` setting read when asked. */
  belowReserve: ManifestBlobsDeps['belowReserve'];
}

export function createFactProviders(deps: FactProviderDeps): FactProvider[] {
  const blobs = createManifestBlobs({ prs: deps.prs, reader: deps.blobReader, belowReserve: deps.belowReserve });
  return [createFileFactProvider({ prs: deps.prs }), createContentFactProvider({ prs: deps.prs, blobs })];
}

export const { connectors, engines, settingKeys } = await createRegistrations(process.env);

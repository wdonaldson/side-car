/**
 * The single wiring file for extension points (ADR-0013): every built-in connector, engine and
 * so on is registered here, with one line. No auto-discovery, no loading from outside the repo.
 * The built-in connectors (GitHub, Azure DevOps) are always registered; the mock engine only in dev and tests.
 */
import {
  FOCUS_REASON_CONTRACT_VERSION,
  REVIEW_ENGINE_CONTRACT_VERSION,
  type Extension,
  type FactProvider,
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ReviewEngine,
  type SourceConnector,
} from '@prdash/contracts';
import { createRegistry, type Logger, type LoggerFactory, type Registry } from '@prdash/core';
import { createAdoConnector, createGithubConnector, createNetworkFetch, networkFromEnv } from './sections/connectors/index.js';
import { registerActivitySettings, registerHistorySettings } from './sections/activity/index.js';
import { loadBuiltinPack, registerCriteriaSettings } from './sections/criteria/index.js';
import { registerAgentRunnerSettings } from './sections/agent-runner/index.js';
import { registerServiceSettings } from './sections/service/settings.js';
import { mentionedReason, ownerReason, raisedReason, registerFocusSettings, requestedReason, yoursReason, type FocusReasonModule } from './sections/focus/index.js';
import { registerRankingSettings } from './sections/ranking/index.js';
import { registerSyncSettings, type PrCache } from './sections/sync/index.js';
import { createContentFactProvider, createFileFactProvider, createManifestBlobs, type ManifestBlobsDeps } from './sections/facts/index.js';
import { createSettingsRegistry, detectEnvironment, registerExtension, registerTimeSettings } from './sections/settings/index.js';

export type Env = Readonly<Record<string, string | undefined>>;

export interface ConnectorLogs {
  /** What the connectors are given: it forwards to whatever is attached, and says nothing before that. */
  factory: LoggerFactory;
  /** Sends the connectors' log lines to these destinations (each bin's own log files), from now on. */
  attach(...factories: LoggerFactory[]): void;
}

/**
 * The connectors are registered when this module loads, before a bin has opened its log files, so their logger is late bound:
 * the bin calls `attach` with its factory (the foreground process, which runs the service and the worker, attaches both). A line is
 * written by the attached factory's own logger, so it is redacted and stamped with the correlation id in force like any other.
 */
export function createConnectorLogs(): ConnectorLogs {
  const targets: LoggerFactory[] = [];
  const forward = (ns: string, path: readonly string[]): Logger => {
    const call = (level: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal') => (evt: string, data?: never): void => {
      for (const f of targets) {
        let logger = f.log(ns as never);
        for (const c of path) logger = logger.child(c);
        logger[level](evt, data);
      }
    };
    return { trace: call('trace'), debug: call('debug'), info: call('info'), warn: call('warn'), error: call('error'), fatal: call('fatal'), child: (c) => forward(ns, [...path, c]) };
  };
  const factory: LoggerFactory = {
    log: (ns) => forward(ns, []),
    withCorrelation: (ids, fn) => (targets[0] === undefined ? fn() : targets[0].withCorrelation(ids, fn)),
    current: () => targets[0]?.current() ?? {},
  };
  return { factory, attach: (...factories) => void targets.push(...factories) };
}

export async function createRegistrations(env: Env, logs?: LoggerFactory) {
  const connectors = createRegistry<SourceConnector>({
    contract: 'source-connector',
    hostVersion: SOURCE_CONNECTOR_CONTRACT_VERSION,
  });
  const engines = createRegistry<ReviewEngine>({
    contract: 'review-engine',
    hostVersion: REVIEW_ENGINE_CONTRACT_VERSION,
  });

  // The Focus reasons: presentation in code, one line each, in tile order. Which PRs a reason holds is data (view criteria), not here.
  const focusReasons = createRegistry<FocusReasonModule>({ contract: 'focus-reason', hostVersion: FOCUS_REASON_CONTRACT_VERSION });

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
  registerFocusSettings(settingKeys);
  // The built-in criteria are the default of the `criteria.items` setting; an invalid built-in pack stops the start, listing why.
  registerCriteriaSettings(settingKeys, loadBuiltinPack());
  const add = <T extends Extension>(registry: Registry<T>, ext: T): void => registerExtension(registry, settingKeys, ext);

  // Behind a company network: an HTTPS proxy and a custom CA bundle from the environment, one dispatcher for both connectors. A proxy
  // that is not a URL, or a CA bundle that cannot be read, stops the start with a message that names it.
  const { fetch: networkFetch } = createNetworkFetch(networkFromEnv(env));
  add(connectors, createGithubConnector({ ...(logs === undefined ? {} : { logs }), fetch: networkFetch }));
  add(connectors, createAdoConnector({ ...(logs === undefined ? {} : { logs }), fetch: networkFetch }));

  add(focusReasons, requestedReason);
  add(focusReasons, raisedReason);
  add(focusReasons, ownerReason);
  add(focusReasons, mentionedReason);
  add(focusReasons, yoursReason);

  // The mock engine is for development and tests only: it is imported, and registered, only when asked for.
  const choice = env['PRDASH_ENGINE'];
  if (choice === 'mock') {
    const { createMockEngine } = await import('@prdash/mock-engine');
    add(engines, createMockEngine());
  } else if (choice !== undefined && choice !== '') {
    throw new Error(`PRDASH_ENGINE must be "mock" or unset, not "${choice}".`);
  }

  return { connectors, engines, focusReasons, settingKeys };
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

/** Where the registered connectors log: each bin attaches its own log files (`connectorLogs.attach(factory)`). */
export const connectorLogs = createConnectorLogs();
export const { connectors, engines, focusReasons, settingKeys } = await createRegistrations(process.env, connectorLogs.factory);

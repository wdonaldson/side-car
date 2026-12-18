/**
 * The wiring of the extension points (ADR-0013): every built-in connector, engine, Focus reason and settings key is registered by its own
 * file in `registration/` (ADR-0025), listed by a generated index; this file builds the registries and runs them. No loading from outside the repo.
 * The built-in connectors (GitHub, Azure DevOps) are always registered; the mock engine only in dev and tests.
 */
import {
  FOCUS_REASON_CONTRACT_VERSION,
  REVIEW_ENGINE_CONTRACT_VERSION,
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ReviewEngine,
  type SourceConnector,
} from '@prdash/contracts';
import { createRegistry, type Logger, type LoggerFactory } from '@prdash/core';
import type { FocusReasonModule } from './sections/focus/index.js';
import { createSettingsRegistry } from './sections/settings/index.js';
import { createRegistrationContext, type Env } from './registration/context.js';
import { REGISTRATIONS } from './registration/index.js';

export type { Env } from './registration/context.js';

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

  // The settings keys: the core ones, and the ones each extension brings. Each built-in is a file in `registration/` (ADR-0025).
  const settingKeys = createSettingsRegistry();
  const ctx = createRegistrationContext({ env, ...(logs === undefined ? {} : { logs }), settingKeys, connectors, engines, focusReasons });
  for (const register of REGISTRATIONS) await register(ctx);

  return { connectors, engines, focusReasons, settingKeys };
}

export { createFactProviders, type FactProviderDeps } from './fact-providers.js';

/** Where the registered connectors log: each bin attaches its own log files (`connectorLogs.attach(factory)`). */
export const connectorLogs = createConnectorLogs();
export const { connectors, engines, focusReasons, settingKeys } = await createRegistrations(process.env, connectorLogs.factory);

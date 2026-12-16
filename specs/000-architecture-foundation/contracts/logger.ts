// Logger port. Package: @prdash/core (pino inside; only core imports pino). See ADR-0017.

export const LOGGER_CONTRACT_VERSION = '1.0.0';

/** prdash:<section>:<component>; a registry test fails on a section not in sections.json. */
export type Namespace = `prdash:${string}:${string}`;

export interface CorrelationIds {
  reqId?: string; cycleId?: string; eventId?: string; jobId?: string;
  runId?: string; actionId?: string; principalId?: string;
}

/** `evt` is a stable event name (e.g. 'sync.cycle.done'); tests assert on it, never on text. */
export interface Logger {
  trace(evt: string, data?: Record<string, unknown>): void;
  debug(evt: string, data?: Record<string, unknown>): void;
  info(evt: string, data?: Record<string, unknown>): void;
  warn(evt: string, data?: Record<string, unknown>): void;
  error(evt: string, data?: Record<string, unknown> & { err?: unknown }): void;
  fatal(evt: string, data?: Record<string, unknown> & { err?: unknown }): void;
  child(component: string): Logger;
}

/**
 * Redaction is the logger's job: Secret values serialize as [secret]; known paths are removed;
 * every string is scanned with the same token patterns as check:secrets. PR text is never logged.
 */
export interface LoggerFactory {
  log(ns: Namespace): Logger;
  withCorrelation<T>(ids: CorrelationIds, fn: () => T): T;   // AsyncLocalStorage
  current(): CorrelationIds;
}

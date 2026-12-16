import { AsyncLocalStorage } from 'node:async_hooks';
import pino from 'pino';
import { redactSecrets, redactString } from './secret.js';

/** prdash:<section>:<component>; a registry test (later) fails on a section not in sections.json. */
export type Namespace = `prdash:${string}:${string}`;

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface CorrelationIds {
  reqId?: string;
  cycleId?: string;
  eventId?: string;
  jobId?: string;
  runId?: string;
  actionId?: string;
  principalId?: string;
}

type Data = Record<string, unknown>;

/** `evt` is a stable event name (e.g. 'sync.cycle.done'); tests assert on it, never on text. */
export interface Logger {
  trace(evt: string, data?: Data): void;
  debug(evt: string, data?: Data): void;
  info(evt: string, data?: Data): void;
  warn(evt: string, data?: Data): void;
  error(evt: string, data?: Data & { err?: unknown }): void;
  fatal(evt: string, data?: Data & { err?: unknown }): void;
  /** `prdash:sync:poller` + 'lease' gives `prdash:sync:poller.lease`. */
  child(component: string): Logger;
}

export interface LoggerFactory {
  log(ns: Namespace): Logger;
  /** Runs `fn` with these ids stamped on every entry, through awaits and timers (AsyncLocalStorage). */
  withCorrelation<T>(ids: CorrelationIds | string, fn: () => T): T;
  current(): CorrelationIds;
}

/** Anything with `write(line)`: a file stream, `process.stdout`, or `memoryDestination()` in tests. */
export interface LogDestination {
  write(line: string): void;
}

export interface LoggerOptions {
  destination: LogDestination;
  /** Default `info`. */
  level?: LogLevel;
}

const NAMESPACE = /^prdash:[a-z][a-z0-9-]*:[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;

export const isNamespace = (value: string): value is Namespace => NAMESPACE.test(value);

function assertNamespace(value: string): Namespace {
  if (!isNamespace(value)) {
    throw new TypeError(`Invalid logger namespace "${value}": expected prdash:<section>:<component>, lowercase`);
  }
  return value;
}

const correlation = new AsyncLocalStorage<CorrelationIds>();

/** Ids stamped on log entries in the current async context. A bare string is the request id. */
export function withCorrelation<T>(ids: CorrelationIds | string, fn: () => T): T {
  const next = typeof ids === 'string' ? { reqId: ids } : ids;
  return correlation.run({ ...correlation.getStore(), ...next }, fn);
}

export const currentCorrelation = (): CorrelationIds => ({ ...correlation.getStore() });

/**
 * The only place pino is imported. Every entry passes through `redactSecrets` before pino sees
 * it: `Secret` values, secret-shaped keys and token-shaped strings (ADR-0017 layers 1 and 2).
 * File rotation is not here yet (#159): give it a destination.
 */
export function createLoggerFactory(options: LoggerOptions): LoggerFactory {
  const root = pino(
    {
      level: options.level ?? 'info',
      base: null,
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      mixin: () => redactSecrets(currentCorrelation()) as Data,
    },
    options.destination,
  );

  const make = (ns: Namespace, base: pino.Logger): Logger => {
    const out = base.child({ ns });
    const emit = (level: LogLevel) => (evt: string, data?: Data) => {
      if (!out.isLevelEnabled(level)) return;
      const entry: Data = { evt: redactString(evt) };
      if (data !== undefined) entry['data'] = redactSecrets(data);
      out[level](entry);
    };
    return {
      trace: emit('trace'),
      debug: emit('debug'),
      info: emit('info'),
      warn: emit('warn'),
      error: emit('error'),
      fatal: emit('fatal'),
      child: (component) => make(assertNamespace(`${ns}.${component}`), base),
    };
  };

  return {
    log: (ns) => make(assertNamespace(ns), root),
    withCorrelation,
    current: currentCorrelation,
  };
}

/** A destination that keeps lines in memory, for tests that assert on what was logged. */
export function memoryDestination() {
  const lines: string[] = [];
  return {
    write(line: string): void {
      lines.push(line);
    },
    lines: (): readonly string[] => lines,
    entries: (): Record<string, unknown>[] => lines.map((l) => JSON.parse(l) as Record<string, unknown>),
    text: (): string => lines.join(''),
    clear(): void {
      lines.length = 0;
    },
  };
}

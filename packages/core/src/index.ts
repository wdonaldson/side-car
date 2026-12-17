/** @prdash/core: Result, Secret, redaction and the namespaced logger. No I/O beyond the log destination you pass in. */

/** A value or an error, returned instead of thrown across section boundaries. */
export type Result<T, E = Error> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

export { MAX_RUNNER_SLOWNESS, QUIET_CALIBRATION_MS, measureCalibration, runnerSlowness } from './runner-slowness.js';
export { REDACTED, Secret, TOKEN_PATTERNS, isSecret, redactSecrets, redactString } from './secret.js';
export type { TokenPattern } from './secret.js';
export {
  createLoggerFactory,
  currentCorrelation,
  isNamespace,
  memoryDestination,
  withCorrelation,
} from './logger.js';
export type {
  CorrelationIds,
  LogDestination,
  LogLevel,
  Logger,
  LoggerFactory,
  LoggerOptions,
  Namespace,
} from './logger.js';
export { RegistryError, createRegistry } from './registry.js';
export type { Registrable, Registry, RegistryErrorCode, RegistryOptions } from './registry.js';

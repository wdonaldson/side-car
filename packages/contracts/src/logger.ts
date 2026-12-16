// Logger port. The types live in @prdash/core, which implements them (pino inside; only core
// imports pino). This file pins the contract version and re-exports them so consumers of
// @prdash/contracts see one surface. See ADR-0017.

export const LOGGER_CONTRACT_VERSION = '1.0.0';

export type {
  CorrelationIds,
  Logger,
  LoggerFactory,
  LogLevel,
  Namespace,
} from '@prdash/core';

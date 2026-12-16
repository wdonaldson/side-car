/** @prdash/core: ids, Result, Clock, logger and redaction (filled in by #158). No I/O. */

/** A value or an error, returned instead of thrown across section boundaries. */
export type Result<T, E = Error> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

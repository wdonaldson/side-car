import { redactString } from '@prdash/core';

/** A row held a value shaped like a token or a key. The message names the field and never the value. */
export class SecretInRowError extends Error {
  constructor(readonly table: string, readonly field: string) {
    super(`A value in ${table}.${field} looks like a secret, so nothing was stored. Store where it is kept, not the secret.`);
    this.name = 'SecretInRowError';
  }
}

/**
 * Refuses a row that holds a secret-shaped value (ADR-0005): every string in it, and every string in an array in it, is
 * scanned with the patterns the logger scrubs. A column that must never hold a secret is guarded here, in the port, so a bug
 * in a caller cannot put one into the database.
 */
export function assertNoSecret(table: string, row: object): void {
  for (const [field, value] of Object.entries(row)) {
    const texts = typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
    for (const text of texts) if (redactString(text) !== text) throw new SecretInRowError(table, field);
  }
}

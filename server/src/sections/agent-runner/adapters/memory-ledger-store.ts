import type { LedgerEntry, LedgerStore, LedgerTx, NewLedgerEntry } from '../domain/ledger-port.js';

/** An in-memory ledger store for tests: copies in and out, and rolls back a transaction that throws. */
export function createMemoryLedgerStore(): LedgerStore {
  const rows: LedgerEntry[] = [];
  const copy = (e: LedgerEntry): LedgerEntry => ({ ...e, scopeKeys: [...e.scopeKeys] });
  const entries = (): readonly LedgerEntry[] => rows.map(copy);
  return {
    atomically<T>(fn: (tx: LedgerTx) => T): T {
      const before = rows.length;
      try {
        return fn({
          entries,
          append(entry: NewLedgerEntry): LedgerEntry {
            const row: LedgerEntry = { ...entry, scopeKeys: [...entry.scopeKeys], seq: rows.length + 1 };
            rows.push(row);
            return copy(row);
          },
        });
      } catch (e) {
        rows.length = before;
        throw e;
      }
    },
    read: (fn) => fn({ entries }),
  };
}

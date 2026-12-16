import { createMemoryLedgerStore } from '../adapters/memory-ledger-store.js';
import { createSqliteLedgerStore, createUlids, openMemoryStorage } from '../../storage/index.js';
import { costLedgerSuite } from './cost-suite.js';

// @AC-F00-9.3: the cost ledger behaves the same over the in-memory store and over SQLite (the `cost_ledger` table).

costLedgerSuite('memory', () => createMemoryLedgerStore());
costLedgerSuite('sqlite', () =>
  createSqliteLedgerStore({ db: openMemoryStorage(), ulid: createUlids({ now: () => Date.UTC(2026, 2, 2) }), localDay: (at) => new Date(at).toISOString().slice(0, 10) }),
);

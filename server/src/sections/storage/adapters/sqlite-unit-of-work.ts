import type { Clock, TxHandles, Ulid, UnitOfWork } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { asPromise } from './as-promise.js';
import { createSqliteActivityTx } from './sqlite-activity-store.js';
import { createSqliteCredentialTx } from './sqlite-credential-store.js';
import { createSqliteCriteriaHistoryTx } from './sqlite-criteria-history-store.js';
import { createSqliteClosedPrTx } from './sqlite-closed-pr-store.js';
import { createSqliteFocusStateTx } from './sqlite-focus-state-store.js';
import { createSqliteDirectoryTx } from './sqlite-directory-store.js';
import { createSqliteEventLogTx } from './sqlite-event-log.js';
import { createSqliteJobStore } from './sqlite-job-store.js';
import { createSqliteLedgerStore } from './sqlite-ledger-store.js';
import { createSqlitePullRequestTx, createSqliteInvolvementTx } from './sqlite-pull-request-store.js';
import { createSqliteSettingsTx } from './sqlite-settings-store.js';
import { createSqliteSourceIdentityTx, createSqliteSourceTx } from './sqlite-source-store.js';
import { createSqliteSyncStateTx } from './sqlite-sync-state-store.js';

/**
 * The UnitOfWork of ADR-0010 over one SQLite connection: `run` is a transaction, `runImmediate` is `BEGIN IMMEDIATE` (leases
 * and budget reservations), and the callback is synchronous. Every repository a section registers is reachable from the
 * callback as `tx.repo(name)` in its synchronous form, and all of them write inside the same transaction, so a unit that
 * touches the job queue, the ledger, the event log, settings and the Activity log commits together or rolls back together.
 * Called inside another transaction on the same connection (a store's own), a unit joins it as a savepoint.
 *
 * A section sees only its own repositories through `forSection`; the composition root holds the one that sees them all.
 */
export type RepositoryFactory<R> = (db: Database.Database) => R;

export interface UnitOfWorkRegistry {
  /** Registers a repository under a name no other repository uses. The factory runs once, the first time a unit asks for it. */
  register<R>(section: string, name: string, factory: RepositoryFactory<R>): void;
  /** Every registered repository: for the composition root, whose units cross sections. */
  unitOfWork(): UnitOfWork;
  /** Only this section's repositories; asking for another section's is an error that names both. */
  forSection(section: string): UnitOfWork;
  /** What is registered, for diagnostics and tests. */
  registered(): readonly { section: string; name: string }[];
}

const isThenable = (v: unknown): boolean => typeof v === 'object' && v !== null && typeof (v as { then?: unknown }).then === 'function';

export function createUnitOfWork(db: Database.Database): UnitOfWorkRegistry {
  const entries = new Map<string, { section: string; factory: RepositoryFactory<unknown>; handle?: { value: unknown } }>();

  const handles = (section: string | undefined): TxHandles => ({
    repo<R>(name: string): R {
      const entry = entries.get(name);
      if (entry === undefined) throw new Error(`No repository "${name}" is registered. Registered: ${[...entries.keys()].join(', ') || 'none'}.`);
      if (section !== undefined && entry.section !== section) throw new Error(`Repository "${name}" belongs to the ${entry.section} section; the ${section} section cannot reach it.`);
      entry.handle ??= { value: entry.factory(db) };
      return entry.handle.value as R;
    },
  });

  const unit = (section: string | undefined): UnitOfWork => {
    const tx = handles(section);
    const wrap = <T>(fn: (tx: TxHandles) => T): (() => T) => (): T => {
      const result = fn(tx);
      // A transaction cannot span an await: refuse it here, inside the transaction, so it rolls back instead of committing half.
      if (isThenable(result)) throw new Error('A unit of work callback is synchronous: it returned a promise, so it was rolled back. Do the awaiting before or after the unit.');
      return result;
    };
    return {
      run: (fn) => asPromise(() => db.transaction(wrap(fn))()),
      runImmediate: (fn) => asPromise(() => db.transaction(wrap(fn)).immediate()),
    };
  };

  return {
    register<R>(section: string, name: string, factory: RepositoryFactory<R>): void {
      const existing = entries.get(name);
      if (existing) throw new Error(`Repository "${name}" is already registered by the ${existing.section} section.`);
      entries.set(name, { section, factory });
    },
    unitOfWork: () => unit(undefined),
    forSection: (section) => unit(section),
    registered: () => [...entries].map(([name, e]) => ({ section: e.section, name })),
  };
}

/** The names the storage repositories are registered under. */
export const REPOSITORIES = {
  jobs: 'jobs', ledger: 'cost-ledger', events: 'event-log', settings: 'settings', activity: 'activity',
  sources: 'sources', sourceIdentities: 'source-identities', syncState: 'sync-state', pullRequests: 'pull-requests', involvement: 'involvement', directory: 'directory',
  credentials: 'credentials', criteriaHistory: 'criteria-history', closedPrs: 'closed-prs', focusState: 'focus-state',
} as const;

export interface StorageRepositoryDeps extends Pick<Clock, 'localDay'> {
  now: () => number;
  ulid: () => Ulid;
}

/**
 * Registers the repositories that exist as SQLite tables today: the job queue and the event log (storage), the cost ledger
 * (agent-runner), settings overrides (settings), the Activity log (activity) and the sync tables: sources and identities,
 * cursors and budgets, cached pull requests and involvement (sync), the directory's accounts, people and teams (directory) and the criteria history (criteria). The closed-PR rows (activity) are registered too, so sync writes one in the unit of work that stores the PR.
 */
export function registerStorageRepositories(registry: UnitOfWorkRegistry, deps: StorageRepositoryDeps): void {
  registry.register('storage', REPOSITORIES.jobs, (db) => createSqliteJobStore(db).read((t) => t));
  registry.register('storage', REPOSITORIES.events, (db) => createSqliteEventLogTx({ db, now: deps.now, ulid: deps.ulid }));
  registry.register('agent-runner', REPOSITORIES.ledger, (db) => createSqliteLedgerStore({ db, ulid: deps.ulid, localDay: deps.localDay }).atomically((t) => t));
  registry.register('settings', REPOSITORIES.settings, (db) => createSqliteSettingsTx(db));
  registry.register('activity', REPOSITORIES.activity, (db) => createSqliteActivityTx(db));
  registry.register('sync', REPOSITORIES.sources, (db) => createSqliteSourceTx({ db }));
  registry.register('sync', REPOSITORIES.sourceIdentities, (db) => createSqliteSourceIdentityTx({ db }));
  registry.register('sync', REPOSITORIES.syncState, (db) => createSqliteSyncStateTx({ db }));
  registry.register('sync', REPOSITORIES.pullRequests, (db) => createSqlitePullRequestTx({ db, now: deps.now }));
  registry.register('sync', REPOSITORIES.involvement, (db) => createSqliteInvolvementTx({ db }));
  registry.register('directory', REPOSITORIES.directory, (db) => createSqliteDirectoryTx(db));
  registry.register('credentials', REPOSITORIES.credentials, (db) => createSqliteCredentialTx(db));
  registry.register('criteria', REPOSITORIES.criteriaHistory, (db) => createSqliteCriteriaHistoryTx(db));
  registry.register('activity', REPOSITORIES.closedPrs, (db) => createSqliteClosedPrTx(db));
  registry.register('focus', REPOSITORIES.focusState, (db) => createSqliteFocusStateTx(db));
}

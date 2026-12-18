import { createIdentityBuilder, createLinkingService } from '../sections/directory/index.js';
import { recurringHandler, type RecurringSpec } from '../sections/service/recurring.js';
import { createSqliteDirectoryStore } from '../sections/storage/index.js';
import { createIdentityReader } from '../sections/sync/index.js';
import type { WorkerContribution } from './context.js';
import { eventLogOf } from './events-prune.contribution.js';
import { identityStoreOf, sourceStoreOf } from './sync.contribution.js';

export const DIRECTORY_REFRESH_KIND = 'directory.refresh';
export const DIRECTORY_REFRESH_EVERY_MS = 60_000;

export const directoryContribution: WorkerContribution = (ctx) => {
  const { db, ulid, principal, logs, now } = ctx;
  const sourceStore = sourceStoreOf(ctx);
  const identityStore = identityStoreOf(ctx);
  const eventLog = eventLogOf(ctx);
  // The directory (F01 T027): accounts, "me" and teams built from what sync recorded about each source's credential. It reads
  // sync's identity tables and writes its own; local only, so it runs while paused.
  const directoryStore = createSqliteDirectoryStore(db);
  const directoryReader = createIdentityReader({ stores: { sources: sourceStore, identities: identityStore } });
  const directoryBuilder = createIdentityBuilder({
    store: directoryStore,
    reader: directoryReader,
    ownerId: principal.id,
    ulid,
  });
  const directoryLinking = createLinkingService({ store: directoryStore, ownerId: principal.id, ulid, now });
  const directoryLog = logs.log('prdash:directory:identity');
  /** What the Identity panel shows, without the times the platform was last asked: it changes only when the panel would. */
  const directoryFingerprint = async (): Promise<string> => {
    const view = await directoryLinking.view();
    const groups = (await directoryReader.read(principal.id)).map((v) => [v.source.id, v.identity.groupsReadable]);
    return JSON.stringify({ groups, people: view.people, suggestions: view.suggestions, accounts: view.accounts.map((a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'firstSeenAt' && k !== 'lastSeenAt'))) });
  };
  let lastDirectory = JSON.stringify({ groups: [], people: [], suggestions: [], accounts: [] });
  const directorySpec: RecurringSpec = { kind: DIRECTORY_REFRESH_KIND, payloadVersion: 1, payload: {}, everyMs: DIRECTORY_REFRESH_EVERY_MS };
  const directoryJob = recurringHandler(
    directorySpec,
    async () => {
      const result = await directoryBuilder.refresh();
      // Accounts that share a verified email are one person (AC-F01-6.2); what the user separated stays separate.
      const linked = await directoryLinking.autoLink();
      if (result.accounts > 0) directoryLog.debug('directory.refreshed', { ...result, linked });
      // Tell an open Identity panel to read again, once per real change (not for each minute the job runs).
      const seen = await directoryFingerprint();
      if (seen !== lastDirectory) {
        lastDirectory = seen;
        await eventLog.append([{ sourceId: 'directory', eventKey: `directory:${ulid()}`, kind: 'directory.changed', backfill: false, payload: {} }]);
      }
    },
    now,
    { pausable: false },
  );
  return { handlers: [directoryJob], recurring: [directorySpec] };
};

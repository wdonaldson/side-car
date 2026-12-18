import { LIVE_KEY_CRITERIA, LIVE_KEY_DIRECTORY } from '@prdash/shared';
import { credentialLiveKeys } from '../sections/credentials/index.js';
import { focusKeysFor } from '../sections/focus/index.js';
import { liveKeysFor } from '../sections/sync/index.js';
import { createSqliteEventLog } from '../sections/storage/index.js';
import type { ServiceContribution } from './context.js';

export const live: ServiceContribution = (ctx) => {
  const { db, now, ulid } = ctx;
  return {
    live: { events: createSqliteEventLog({ db, now, ulid }), keysFor: (event) => [...(event.kind === 'directory.changed' ? [LIVE_KEY_DIRECTORY] : event.kind === 'criteria.changed' ? [LIVE_KEY_CRITERIA] : event.kind === 'credential.status.changed' ? credentialLiveKeys(event) : liveKeysFor(event)), ...focusKeysFor(event)] },
  };
};

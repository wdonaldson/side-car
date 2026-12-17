// Warnings and their events (F12 T019 to T021, AC-F12-4.1, AC-F12-4.2): loose permissions on a token file or key, a credential about
// to expire or expired, one that cannot be read, one the platform refused. Each is worked out from the stored status and the
// reference with a clock; a change a user can see appends `credential.status.changed`, and an entry goes in Activity once per
// credential per day for `expiring`, `failed` and `unavailable`. Nothing here holds or names a secret: the entries carry the
// credential's name and id, never its locator or a value.

import type { ChangeEvent, EventLog } from '@prdash/contracts';
import { fileModeOf } from '../adapters/file-mode.js';
import { expiryOf, type ExpiryFinding } from '../domain/expiry.js';
import { parseLocator } from '../domain/locator.js';
import { permsFinding } from '../domain/perms.js';
import type { CredentialRefRow, CredentialResultName, CredentialStatusRow, CredentialStore } from '../domain/store.js';

export type ActivityEvent = 'expiring' | 'failed' | 'unavailable';

/** Where the Activity entries go. Implemented where the app is composed, over the activity section; this section cannot import it. */
export interface WarningActivity {
  /** Records the entry unless one for this credential and event was already recorded today (the person's local day). True when it recorded one. */
  recordOncePerDay(entry: { credentialId: string; name: string; event: ActivityEvent }, at: number): Promise<boolean>;
}

/** The count of open pull requests that depend on a credential, by its scope (a source, organisation, project or repository). Injected from sync's data where the API is composed. */
export type OpenPrCount = (scopeRef: string) => Promise<number>;

export interface WarningsDeps {
  store: CredentialStore;
  ownerId: string;
  now: () => number;
  platform: NodeJS.Platform;
  /** What `~/` means in a locator. */
  home?: string;
  /** The permission bits of a file. Default: `stat`. */
  fileMode?: (path: string) => Promise<number | undefined>;
  events?: Pick<EventLog, 'append'>;
  activity?: WarningActivity;
  openPrs?: OpenPrCount;
  log?: { warn(event: string, data?: Record<string, unknown>): void };
}

/** One credential that ends within the warning window or has ended, and what depends on it. The Critical system item is the ones with `openPrs > 0`. */
export interface ExpiringCredential {
  credentialId: string;
  name: string;
  scopeRef: string;
  expiresAt: number;
  state: 'expiring' | 'expired';
  /** Whole days left, rounded up; absent once it has expired. */
  daysLeft?: number;
  /** Open pull requests in the cache that were read with it. */
  openPrs: number;
  /** True when any pull request depends on it: the Critical system item (F18, F03). */
  critical: boolean;
}

export interface Warnings {
  /**
   * Looks again at one credential: the permission bits of its file now, the expiry and the last result. Stores a changed permission
   * warning, appends an event for each change a user can see, and records the day's Activity entry. `before` is the status as it
   * was before a change the caller just made, so a new result is seen as a change; `null` says there was none, and leaving it out says the status is as it is.
   */
  evaluate(ref: CredentialRefRow, before?: CredentialStatusRow | null): Promise<CredentialStatusRow | undefined>;
  evaluateAll(): Promise<void>;
  expiringCredentials(now?: number): Promise<ExpiringCredential[]>;
}

const blank = (credentialRefId: string): CredentialStatusRow => ({
  credentialRefId, identityLogin: null, identityId: null, scopes: null, expiresAt: null, permsWarning: null, permsMode: null,
  lastTestAt: null, lastResult: null, lastResultDetail: null, gitResult: null, gitRepo: null,
});

const FAILED: ReadonlySet<CredentialResultName> = new Set(['rejected', 'sso-required', 'no-access', 'unreachable', 'git-failed']);

/** Every Activity event a status calls for, each once: an expiry, and what the last Test or use said. A credential can be both expiring and refused. */
function activityEventsOf(expiry: ExpiryFinding, result: CredentialResultName | null): ActivityEvent[] {
  const out: ActivityEvent[] = [];
  if (expiry.state === 'expiring' || expiry.state === 'expired') out.push('expiring');
  if (result === 'unavailable') out.push('unavailable');
  else if (result !== null && FAILED.has(result)) out.push('failed');
  return out;
}

export function createWarnings(deps: WarningsDeps): Warnings {
  const { store, now } = deps;
  const fileMode = deps.fileMode ?? fileModeOf;

  /** The file whose permission bits matter: a token file or a key. Other kinds keep nothing on disk that this section reads. */
  function pathOf(ref: CredentialRefRow): string | undefined {
    if (ref.kind !== 'file' && ref.kind !== 'ssh-key') return undefined;
    const parsed = parseLocator(ref.kind, ref.locator, deps.home === undefined ? {} : { home: deps.home });
    return parsed.ok && (parsed.value.kind === 'file' || parsed.value.kind === 'ssh-key') ? parsed.value.path : undefined;
  }

  async function emit(sourceId: string, eventKey: string, payload: ChangeEvent['payload']): Promise<void> {
    if (deps.events === undefined) return;
    await deps.events.append([{ sourceId, eventKey, kind: 'credential.status.changed', backfill: false, payload }]);
  }

  async function evaluate(ref: CredentialRefRow, was?: CredentialStatusRow | null): Promise<CredentialStatusRow | undefined> {
    const at = now();
    const before = was === undefined ? await store.status(ref.id) : (was ?? undefined);
    let status = await store.status(ref.id);

    // Permissions: the bits now. Written only when they differ from what is stored.
    const path = pathOf(ref);
    if (path !== undefined) {
      const found = permsFinding(await fileMode(path), deps.platform);
      const warning = found?.warning ?? null;
      const mode = found?.mode ?? null;
      if ((status?.permsWarning ?? null) !== warning || (status?.permsMode ?? null) !== mode) {
        status = { ...(status ?? blank(ref.id)), permsWarning: warning, permsMode: mode };
        await store.putStatus(status);
        await emit(ref.scopeRef, `credential:${ref.id}:perms:${mode ?? 'ok'}`, { credentialId: ref.id, change: 'permissions', warning: warning ?? 'none' });
      }
    }

    // Expiry: the state is not stored, so the event's key says which state and which date: the log keeps one of each.
    const expiry = expiryOf({ platform: status?.expiresAt ?? null, recorded: ref.expiresAt }, at);
    if (expiry.state === 'expiring' || expiry.state === 'expired') {
      await emit(ref.scopeRef, `credential:${ref.id}:expiry:${expiry.state}:${expiry.expiresAt}`, {
        credentialId: ref.id, change: 'expiry', state: expiry.state, expiresAt: expiry.expiresAt ?? null,
      });
    }

    // A new result: a Test or a use that said something different from before.
    const result = status?.lastResult ?? null;
    if (result !== null && (before?.lastResult ?? null) !== result) {
      await emit(ref.scopeRef, `credential:${ref.id}:result:${result}:${status?.lastTestAt ?? at}`, { credentialId: ref.id, change: 'result', result });
    }

    if (deps.activity !== undefined) {
      for (const event of activityEventsOf(expiry, result)) await deps.activity.recordOncePerDay({ credentialId: ref.id, name: ref.name, event }, at);
    }
    return status;
  }

  const safely = async (ref: CredentialRefRow, before?: CredentialStatusRow | null): Promise<CredentialStatusRow | undefined> => {
    try {
      return await evaluate(ref, before);
    } catch (error) {
      // A warning that cannot be worked out must not stop a credential from being used or listed.
      deps.log?.warn('credential.warnings.failed', { id: ref.id, error: error instanceof Error ? error.name : 'error' });
      return undefined;
    }
  };

  return {
    evaluate: safely,

    async evaluateAll() {
      try {
        for (const ref of await store.list(deps.ownerId)) await safely(ref);
      } catch (error) {
        deps.log?.warn('credential.warnings.failed', { error: error instanceof Error ? error.name : 'error' });
      }
    },

    async expiringCredentials(at = now()) {
      const statuses = new Map((await store.statuses(deps.ownerId)).map((s) => [s.credentialRefId, s]));
      const out: ExpiringCredential[] = [];
      for (const ref of await store.list(deps.ownerId)) {
        const found = expiryOf({ platform: statuses.get(ref.id)?.expiresAt ?? null, recorded: ref.expiresAt }, at);
        if ((found.state !== 'expiring' && found.state !== 'expired') || found.expiresAt === undefined) continue;
        const openPrs = deps.openPrs === undefined ? 0 : await deps.openPrs(ref.scopeRef);
        out.push({
          credentialId: ref.id, name: ref.name, scopeRef: ref.scopeRef, expiresAt: found.expiresAt, state: found.state,
          ...(found.daysLeft === undefined ? {} : { daysLeft: found.daysLeft }), openPrs, critical: openPrs > 0,
        });
      }
      return out.sort((a, b) => a.expiresAt - b.expiresAt || a.credentialId.localeCompare(b.credentialId));
    },
  };
}

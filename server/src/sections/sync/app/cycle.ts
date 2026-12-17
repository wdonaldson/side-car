import { belowReserve, shutUntil } from '../domain/budget.js';
import type {
  ActivityData, ClosedPrStore, ConnectorReads, InvolvementReason, PrKey, PullRequestDetail, ReadOptions, ScopeRef, SourceConnector, SourceIdentityRow, SourceIdentityStore, SourceRef, SourceRow, SourceStore, SyncCycleRow,
  SyncStateStore, SyncTrigger, TxHandles, UnitOfWork, Ulid,
} from '@prdash/contracts';
import type { Logger } from '@prdash/core';
import { isCredentialUnavailable } from '../../credentials/index.js';
import { REPOSITORIES, type EventLogStore, type Sync } from '../../storage/index.js';
import { closedPrRowOf } from '../domain/closed-pr.js';
import { SYNC_DEFAULTS } from '../domain/settings.js';
import { UNREACHABLE_REASON } from '../domain/status.js';
import { deriveEvents, type DerivedEvent, type MeAccount } from '../domain/derive-events.js';
import type { PrCache } from './pr-cache.js';
import type { SourceCredentials } from './sources.js';
import type { IdentityCapture } from './identity-capture.js';

/**
 * One poll of one source (plan D3). Reads what changed since the cursor, fetches those PRs, and for each one in a single
 * transaction writes the PR and its involvement and appends the events the change derives to; then records the cycle. A source
 * that runs out of budget stops alone and says when it may try again; what it fetched stays, and the cursor only moves past
 * what it fetched, so the next cycle resumes where this one stopped.
 *
 * It only reads: the connector's read port is all it is given (FR-010).
 */

/** Why a cycle could not start at all: the job turns `no-credential` into a wait and logs the rest. */
export class CycleError extends Error {
  constructor(readonly code: 'no-credential' | 'no-connector', message: string) {
    super(message);
    this.name = 'CycleError';
  }
}

export interface CycleDeps {
  /** Reads. Every write goes through the unit of work, so a PR, its events and the cursor land together or not at all. */
  stores: { sources: SourceStore; identities: SourceIdentityStore; state: SyncStateStore };
  unitOfWork: UnitOfWork;
  cache: PrCache;
  connectors: { list(): readonly SourceConnector[] };
  credentials: SourceCredentials;
  /** The resolved `sync.excluded` of a scope (the settings cascade): an excluded repo is dropped before any request. */
  excluded(scope: ScopeRef): Promise<boolean>;
  /** The resolved `sync.rateReservePercent`. */
  reservePercent(): Promise<number>;
  /** The resolved `sync.fullRefreshEvery`: every this many cycles one lists the open PRs without the cursor. Default 30. */
  fullRefreshEvery?: () => Promise<number>;
  now: () => number;
  ulid: () => Ulid;
  /** The Activity writer: one `sync` entry per cycle. */
  activity?: (data: ActivityData) => Promise<void>;
  /** Records who the credential is and its groups at the start of each cycle (F01 T027). Absent: the identity stays as `add` and rediscover left it. */
  identity?: IdentityCapture;
  log?: Logger;
  /** Details fetched at once. Default 4. */
  concurrency?: number;
}

export interface CycleOptions {
  trigger: SyncTrigger;
  signal: AbortSignal;
}

export type CycleResult =
  /** The source was removed: nothing ran. */
  | { state: 'gone' }
  | { state: 'ok' | 'partial' | 'failed'; cycleId: string; prsChanged: number; events: number; apiCalls: number; reason?: string; resumeAt?: number; waitFor?: 'credential' };

/** Changes older than this are read again each cycle, so a platform clock a little behind ours cannot hide one. Safe because events dedupe. */
export const DEFAULT_OVERLAP_MS = 5 * 60_000;
const CHANGES = 'changes';
const WHOLE_SOURCE = '';
/** The cursor row that holds the full-refresh bookkeeping: cycles since the last full one, and what was excluded when it last listed. */
const FULL_REFRESH = 'full-refresh';
/** The cursor row that holds the PRs that could not be stored: how many cycles tried each, and the time of the change that was fetched. */
const STORE_FAILURES = 'store-failures';
/**
 * The cursor row that says the open PRs were read once since the assignees and commit trailers were kept (F04). A PR cached before then
 * holds NULL for both, which reads as not known; a source without the row is read in full once so the app does not wait for each PR to
 * change. The row has no content: its presence is the record.
 */
const PROVENANCE = 'provenance';
/** A PR that cannot be stored is asked for at each poll this many times; after that it waits for the next full refresh. */
const STORE_TRIES = 3;

type StoreFailures = Map<PrKey, { tries: number; at: number }>;

const parseStoreFailures = (token: string | null | undefined): StoreFailures => {
  const out: StoreFailures = new Map();
  try {
    for (const [k, v] of Object.entries(JSON.parse(token ?? '{}') as Record<string, { tries?: unknown; at?: unknown }>)) {
      if (typeof v.tries === 'number' && typeof v.at === 'number') out.set(k as PrKey, { tries: v.tries, at: v.at });
    }
  } catch {
    // An unreadable record is the same as none: the full refresh finds what was missed.
  }
  return out;
};

/**
 * `unfinished` says a full refresh stopped before it read everything (the rate reserve, a limit): it stays due, and `read` is where it
 * got to, the time of the change of each PR it read, so the next cycle goes on from there and skips what it read unless it changed since.
 */
interface FullRefreshState { sinceFull: number; excluded: string[]; unfinished?: boolean; read?: Record<string, number> }

const parseFullRefresh = (token: string | null | undefined): FullRefreshState => {
  try {
    const v = JSON.parse(token ?? '') as Partial<FullRefreshState>;
    const read = v.read !== null && typeof v.read === 'object' ? Object.fromEntries(Object.entries(v.read).filter(([, at]) => typeof at === 'number')) : undefined;
    return {
      sinceFull: typeof v.sinceFull === 'number' ? v.sinceFull : 0,
      excluded: Array.isArray(v.excluded) ? v.excluded.filter((k): k is string => typeof k === 'string') : [],
      ...(v.unfinished === true ? { unfinished: true } : {}),
      ...(read === undefined ? {} : { read }),
    };
  } catch {
    return { sinceFull: 0, excluded: [] };
  }
};

const under = (key: string, ancestor: string): boolean => key === ancestor || key.startsWith(`${ancestor}/`);
const DEFAULT_CONCURRENCY = 4;

const silent: Logger = {
  trace: () => undefined, debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, fatal: () => undefined,
  child: () => silent,
};

interface Fetch {
  prKey: PrKey;
  /** Platform time of the change that put it on the list. */
  at: number;
  reasons: readonly InvolvementReason[];
}

const codeOf = (e: unknown): string | undefined => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};
const retryAtOf = (e: unknown): number | undefined => {
  const at = (e as { retryAt?: unknown } | null)?.retryAt;
  return typeof at === 'number' ? at : undefined;
};
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface Cycle {
  run(sourceId: string, options: CycleOptions): Promise<CycleResult>;
}

export function createCycle(deps: CycleDeps): Cycle {
  const { stores, unitOfWork, cache, now } = deps;
  const log = deps.log ?? silent;
  const concurrency = Math.max(1, deps.concurrency ?? DEFAULT_CONCURRENCY);
  const stateTx = (tx: TxHandles): Sync<SyncStateStore> => tx.repo<Sync<SyncStateStore>>(REPOSITORIES.syncState);
  const eventsTx = (tx: TxHandles): Sync<EventLogStore> => tx.repo<Sync<EventLogStore>>(REPOSITORIES.events);
  const closedTx = (tx: TxHandles): Sync<ClosedPrStore> => tx.repo<Sync<ClosedPrStore>>(REPOSITORIES.closedPrs);

  async function readsFor(source: SourceRow, ref: SourceRef): Promise<ConnectorReads> {
    const connector = deps.connectors.list().find((c) => c.platform === source.platform);
    if (connector === undefined) throw new CycleError('no-connector', `No connector is registered for ${source.platform}.`);
    const tokens = await deps.credentials.tokenSource(ref);
    if (tokens === undefined) throw new CycleError('no-credential', `No credential is set up for ${source.displayName}.`);
    return connector.create(ref, tokens).reads;
  }

  /**
   * What this source reads: the repo scopes the credential can see, minus the excluded ones, and the keys of everything the user
   * excluded (a repo, or an org or project with repos under it), which the connector is told so that it never asks about them.
   */
  async function includedScopes(sourceId: string): Promise<{ scopes: string[]; excluded: string[] }> {
    const nodes = await stores.sources.nodes(sourceId);
    const scopes: string[] = [];
    const excluded: string[] = [];
    for (const n of nodes) {
      const out = await deps.excluded({ level: n.level === 'repo' ? 'repo' : 'org', key: n.naturalKey });
      if (out) excluded.push(n.naturalKey);
      if (n.level === 'repo' && n.access === 'ok' && !out) scopes.push(n.naturalKey);
    }
    return { scopes, excluded };
  }

  const meOf = (identity: SourceIdentityRow | undefined): MeAccount[] => (identity === undefined ? [] : [{ platformUserId: identity.platformUserId, login: identity.login }]);

  async function run(sourceId: string, options: CycleOptions): Promise<CycleResult> {
    const source = await stores.sources.get(sourceId);
    if (source === undefined) return { state: 'gone' };
    const ref: SourceRef = { sourceId, baseUrl: source.baseUrl, edition: source.edition };
    const reads = await readsFor(source, ref);

    const startedAt = now();
    const cycleId = deps.ulid();
    const correlationId = `sync-${cycleId}`;
    const cycle: SyncCycleRow = { id: cycleId, sourceId, startedAt, finishedAt: null, state: 'running', partialReason: null, resumeAt: null, prsChanged: 0, events: 0, apiCalls: 0, rateRemaining: null, trigger: options.trigger, correlationId };
    await unitOfWork.run((tx) => stateTx(tx).startCycle(cycle));
    const ids = { source: sourceId, cycle: cycleId, correlationId };
    const clog = {
      info: (evt: string, data: Record<string, string | number | boolean> = {}): void => log.info(evt, { ...ids, ...data }),
      warn: (evt: string, data: Record<string, string | number | boolean> = {}): void => log.warn(evt, { ...ids, ...data }),
      error: (evt: string, data: Record<string, string | number | boolean> = {}): void => log.error(evt, { ...ids, ...data }),
    };

    let prsChanged = 0;
    let events = 0;
    let details = 0;
    let stop: { state: 'partial' | 'failed'; reason: string; resumeAt?: number; waitFor?: 'credential' } | undefined;
    let cursorAt: number | undefined;

    // A budget that is shut says so before anything is asked.
    // That is a wait the platform named (a limit's reset, a Retry-After), or a window left below the reserve the user keeps for their own tools.
    const budget = await stores.state.getBudget(sourceId);
    const reserve = await deps.reservePercent();
    const shut = shutUntil(budget, startedAt, reserve);
    if (shut !== undefined) stop = { state: 'partial', reason: shut.reason, resumeAt: shut.resumeAt };

    if (stop === undefined) await deps.identity?.run(ref, reads);
    const identity = await stores.identities.get(sourceId);
    const me = meOf(identity);
    const row = await stores.state.getCursor(sourceId, WHOLE_SOURCE, CHANGES);
    // Until a cycle has gone through to its end, everything it records is history (a first sync can take several cycles).
    const backfill = row === undefined || row.lastFullAt === null;
    const overlap = row?.overlapMs ?? DEFAULT_OVERLAP_MS;
    const since = row?.cursorAt == null ? undefined : Math.max(0, row.cursorAt - overlap);

    // The PRs that could not be stored in an earlier cycle: asked for again at this poll (a few times), whatever the cursor says.
    const failuresRow = await stores.state.getCursor(sourceId, WHOLE_SOURCE, STORE_FAILURES);
    const provenanceRow = await stores.state.getCursor(sourceId, WHOLE_SOURCE, PROVENANCE);
    const failures = parseStoreFailures(failuresRow?.cursorToken);
    let failuresChanged = false;
    /** One more try for a PR that could not be read or stored, up to STORE_TRIES; a new change on one that used them earns one more. */
    const miss = (prKey: PrKey, at: number): number => {
      const held = failures.get(prKey);
      const tries = held === undefined ? 1 : held.tries >= STORE_TRIES ? STORE_TRIES : held.tries + 1;
      failures.set(prKey, { tries, at: Math.max(held?.at ?? 0, at) });
      failuresChanged = true;
      return tries;
    };
    let fullCycle = false;
    let queue: Fetch[] = [];
    let nextFull: FullRefreshState | undefined;
    let heldFull: FullRefreshState = { sinceFull: 0, excluded: [] };
    /** What a full refresh read in this cycle (and in the unfinished ones before it): the time of the change each was read at. */
    const readNow: Record<string, number> = {};
    if (stop === undefined) {
      try {
        const { scopes, excluded } = await includedScopes(sourceId);
        // A PR whose repository the user left out, or that is no longer in the source's scopes, is forgotten: nothing is asked about it.
        const inScope = new Set(scopes.map((k) => k.toLowerCase()));
        for (const k of [...failures.keys()]) {
          const repo = /^(.+)[#!]\d+$/.exec(k)?.[1];
          if (repo === undefined || !inScope.has(repo.toLowerCase())) { failures.delete(k); failuresChanged = true; }
        }
        // The safety net for what the cursor misses: every Nth cycle lists the open PRs without it, and a repo that was excluded and is
        // included again is read in full at once, since what changed while it was left out is behind the cursor.
        const held = parseFullRefresh((await stores.state.getCursor(sourceId, WHOLE_SOURCE, FULL_REFRESH))?.cursorToken);
        heldFull = held;
        const every = Math.max(1, (await deps.fullRefreshEvery?.()) ?? SYNC_DEFAULTS.fullRefreshEvery);
        // A source this version has not kept the record for yet (an older version skipped PRs it could not read and moved the cursor past
        // them, and left no trace) is read in full once, so those PRs come back without the user asking.
        const due = since === undefined || held.sinceFull + 1 >= every || failuresRow === undefined || provenanceRow === undefined || held.unfinished === true;
        const lifted = scopes.filter((k) => held.excluded.some((x) => under(k, x)) && !excluded.some((x) => under(k, x)));
        fullCycle = due;
        queue = await listFetches(reads, ref, scopes, { excluded }, due ? undefined : since, options.signal, identity?.platformUserId, due ? [] : lifted, [...failures].filter(([, v]) => due || v.tries < STORE_TRIES).map(([prKey, v]) => ({ prKey, at: v.at, reasons: [] })));
        // A PR that has used up its tries waits for a full refresh, which asks for it by its key even when it has closed since (a full
        // refresh lists open PRs only). A hint for the change it failed on repeats until the cursor passes it and does not earn another
        // try; a later change does, one more.
        queue = queue.filter((f) => {
          const held = failures.get(f.prKey);
          return fullCycle || held === undefined || held.tries < STORE_TRIES || f.at > held.at;
        });
        // A full refresh that stopped goes on where it stopped: what it read is not read again, unless it changed since (or it is a PR
        // that could not be stored, which has its own tries).
        if (due && held.unfinished === true && held.read !== undefined) {
          Object.assign(readNow, held.read);
          const was = held.read;
          const changed = (f: Fetch): boolean => was[f.prKey] !== undefined && f.at > (was[f.prKey] as number);
          queue = queue.filter((f) => failures.has(f.prKey) || was[f.prKey] === undefined || changed(f));
          // What changed since it was read comes first (it is the freshest news, and a refresh too big for a window must not leave it to the end).
          queue = [...queue.filter(changed), ...queue.filter((f) => !changed(f))];
        }
        // Counted only once the list was read: a cycle that could not reach the platform does not bring the next full refresh closer.
        // A PR the cache holds as closed is not fetched again for a hint that says nothing newer than what was stored: a closed PR is
        // read once (F02 AC-F02-7.3), and a hint for the change it closed on repeats until the cursor passes it. A later change
        // (a reopen moves the update time) is fetched, and so is a PR that could not be stored (its retry, T055).
        const fresh: Fetch[] = [];
        for (const f of queue) {
          const cached = await cache.get(f.prKey);
          if (cached !== undefined && cached.detail.state !== 'open' && f.at <= cached.detail.updatedAt && !failures.has(f.prKey)) continue;
          fresh.push(f);
        }
        queue = fresh;
        nextFull = { sinceFull: due ? 0 : held.sinceFull + 1, excluded };
      } catch (e) {
        stop = stopFor(e, 'listing changes');
        clog.warn('cycle.list-failed', { code: codeOf(e) ?? 'unknown', reason: stop.reason });
      }
    }

    let done = 0;
    while (stop === undefined && done < queue.length) {
      if (options.signal.aborted) {
        stop = { state: 'partial', reason: 'stopped' };
        break;
      }
      const batch = queue.slice(done, done + concurrency);
      const fetched = await Promise.allSettled(batch.map((f) => reads.getPrDetail(f.prKey)));
      details += batch.length;
      let stoppedAt = batch.length;
      for (let i = 0; i < batch.length; i += 1) {
        const f = batch[i] as Fetch;
        const r = fetched[i] as PromiseSettledResult<PullRequestDetail>;
        if (r.status === 'rejected') {
          const code = codeOf(r.reason);
          if (code === 'rate-limited' || code === 'unauthorized' || code === 'unreachable') {
            stop = stopFor(r.reason, `fetching ${f.prKey}`);
            stoppedAt = i;
            break;
          }
          if (code === 'not-found' || code === 'no-access' || code === 'sso-required') {
            // A PR that is gone, or that this credential may not read, does not stop the others and is not asked for again.
            clog.warn('cycle.pr-skipped', { prKey: f.prKey, code });
            if (failures.delete(f.prKey)) failuresChanged = true;
            if (fullCycle) readNow[f.prKey] = f.at;
            continue;
          }
          // Anything else (the platform's answer was not understood, or the error is not known): the PR is not up to date. The cursor goes on,
          // the others are read, this one is asked for again at the next polls, and the status says so.
          clog.warn('cycle.pr-unread', { prKey: f.prKey, code: code ?? 'unknown', tries: miss(f.prKey, f.at) });
          if (fullCycle) readNow[f.prKey] = f.at;
          continue;
        }
        if (fullCycle) readNow[f.prKey] = f.at;
        try {
          const result = await ingest(source, f, r.value, me, identity?.platformUserId, backfill);
          prsChanged += 1;
          events += result;
          if (failures.delete(f.prKey)) failuresChanged = true;
        } catch (e) {
          // Not stored: the cursor goes on (the others are not held back), and this PR is asked for again at the next polls.
          clog.error('cycle.ingest-failed', { prKey: f.prKey, tries: miss(f.prKey, f.at), error: messageOf(e) });
        }
      }
      done += stoppedAt;
      if (stop !== undefined) break;
      // Out of budget (below the user's reserve): stop here, keep what was fetched.
      const snapshot = reads.rateBudget();
      await unitOfWork.run((tx) => stateTx(tx).putBudget({
        sourceId, limit: snapshot.limit ?? 0, remaining: snapshot.remaining, used: snapshot.used ?? 0, resetAt: snapshot.resetAt, resumeAt: null, observedAt: now(), kind: 'primary',
      }));
      if (belowReserve(snapshot, reserve) && done < queue.length) {
        stop = { state: 'partial', reason: 'rate reserve reached', resumeAt: snapshot.resetAt };
      }
    }

    // The cursor moves only past what was fetched: to the oldest change not yet read, or, when all was read, the newest one.
    const unfetched = queue.slice(done);
    if (stop === undefined) {
      const newest = queue.reduce((m, f) => Math.max(m, f.at), 0);
      cursorAt = Math.max(row?.cursorAt ?? 0, newest) || startedAt;
    } else if (unfetched.length > 0) {
      // One millisecond short of the first change not read, so a cursor at or past a change's time says it was stored (a connector that
      // holds a change until then, as the Azure DevOps one does, relies on that): a stopped cycle never leaves the cursor at an unread change.
      cursorAt = Math.min(...unfetched.map((f) => f.at)) - 1;
    }

    const finishedAt = now();
    const snapshot = reads.rateBudget();
    // A PR that could not be read or stored is said so for as long as it is not, whatever else the cycle did.
    const unstored = failures.size;
    const reason = stop?.reason ?? (unstored > 0 ? `${unstored} pull request${unstored === 1 ? '' : 's'} could not be updated` : undefined);
    const state: 'ok' | 'partial' | 'failed' = stop?.state ?? (unstored > 0 ? 'partial' : 'ok');
    const apiCalls = Math.max(details, snapshot.used ?? 0);
    const cycleEvent: DerivedEvent = {
      sourceId, eventKey: `cycle:${cycleId}`, kind: state === 'ok' ? 'sync.cycle.completed' : 'sync.cycle.partial', platformAt: finishedAt, backfill: false,
      payload: { cycleId, state, prsChanged, events },
    };
    await unitOfWork.run((tx) => {
      const s = stateTx(tx);
      if (stop?.reason === 'rate-limited' && stop.resumeAt !== undefined) {
        s.putBudget({ sourceId, limit: snapshot.limit ?? 0, remaining: snapshot.remaining, used: snapshot.used ?? 0, resetAt: snapshot.resetAt, resumeAt: stop.resumeAt, observedAt: finishedAt, kind: 'retry-after' });
      } else if (budget?.resumeAt != null && stop === undefined) {
        s.putBudget({ ...budget, resumeAt: null, observedAt: finishedAt });
      }
      // Counted only when the cycle read everything it was to: one that stopped early leaves the full refresh (and the repos it was to read
      // again after an exclusion was lifted) due.
      if (nextFull !== undefined && stop === undefined) {
        s.putCursor({ sourceId, scopeKey: WHOLE_SOURCE, kind: FULL_REFRESH, cursorAt: null, cursorToken: JSON.stringify(nextFull), lastFullAt: null, overlapMs: overlap });
      } else if (nextFull !== undefined && fullCycle) {
        // A full refresh that stopped (the rate reserve, a limit, an unreachable platform) stays due and goes on where it stopped.
        s.putCursor({
          sourceId, scopeKey: WHOLE_SOURCE, kind: FULL_REFRESH, cursorAt: null, lastFullAt: null, overlapMs: overlap,
          cursorToken: JSON.stringify({ ...heldFull, unfinished: true, read: readNow } satisfies FullRefreshState),
        });
      }
      if (failuresChanged || (failuresRow === undefined && stop === undefined)) {
        s.putCursor({ sourceId, scopeKey: WHOLE_SOURCE, kind: STORE_FAILURES, cursorAt: null, cursorToken: JSON.stringify(Object.fromEntries(failures)), lastFullAt: null, overlapMs: overlap });
      }
      // Written when the read that was due for it finished (a cycle that stopped early leaves it due): the open PRs now hold what the platform said.
      if (provenanceRow === undefined && stop === undefined && fullCycle) {
        s.putCursor({ sourceId, scopeKey: WHOLE_SOURCE, kind: PROVENANCE, cursorAt: null, cursorToken: null, lastFullAt: null, overlapMs: overlap });
      }
      if (cursorAt !== undefined) {
        s.putCursor({ sourceId, scopeKey: WHOLE_SOURCE, kind: CHANGES, cursorAt, cursorToken: null, lastFullAt: stop === undefined ? finishedAt : row?.lastFullAt ?? null, overlapMs: overlap });
      }
      s.finishCycle(cycleId, {
        finishedAt, state, partialReason: reason ?? null, resumeAt: stop?.resumeAt ?? null, prsChanged, events, apiCalls, rateRemaining: snapshot.remaining,
      });
      eventsTx(tx).append([cycleEvent]);
    });
    clog.info('cycle.finished', { state, prsChanged, events, apiCalls, ...(reason === undefined ? {} : { reason }) });
    await deps.activity?.({
      kind: 'sync', source: sourceId, durationMs: finishedAt - startedAt, prsChanged, events, apiCalls, rateRemaining: snapshot.remaining, ...(reason === undefined ? {} : { partial: reason }),
    }).catch((e: unknown) => clog.warn('activity.failed', { error: messageOf(e) }));

    return { state, cycleId, prsChanged, events, apiCalls, ...(reason === undefined ? {} : { reason }), ...(stop?.resumeAt === undefined ? {} : { resumeAt: stop.resumeAt }), ...(stop?.waitFor === undefined ? {} : { waitFor: stop.waitFor }) };
  }

  /** Why a cycle stopped: a limit waits for its reset, a rejected credential waits for a new one, anything else is a failed cycle the next tick retries. */
  function stopFor(e: unknown, what: string): { state: 'partial' | 'failed'; reason: string; resumeAt?: number; waitFor?: 'credential' } {
    // A credential that cannot be read (its file is gone, the keychain says no, the CLI is signed out) waits for the user; its message names the credential and never a value.
    if (isCredentialUnavailable(e)) return { state: 'failed', reason: e.message, waitFor: 'credential' };
    switch (codeOf(e)) {
      case 'rate-limited': return { state: 'partial', reason: 'rate-limited', resumeAt: retryAtOf(e) ?? now() + 60_000 };
      case 'unauthorized': return { state: 'failed', reason: 'credential rejected', waitFor: 'credential' };
      case 'unreachable': return { state: 'failed', reason: UNREACHABLE_REASON };
      case 'no-access': case 'sso-required': return { state: 'failed', reason: `no access (${what})` };
      default: return { state: 'failed', reason: `${what}: ${messageOf(e)}` };
    }
  }

  /** One PR, one transaction: the PR and its children, why the user is involved, and the events the change derives. Returns how many events were new. */
  async function ingest(source: SourceRow, f: Fetch, detail: PullRequestDetail, me: readonly MeAccount[], accountId: string | undefined, backfill: boolean): Promise<number> {
    const sourceId = source.id;
    let appended = 0;
    await cache.ingest({ detail, sourceId }, accountId !== undefined && f.reasons.length > 0 ? { accountId, reasons: f.reasons } : undefined, {
      ...(detail.prKey === f.prKey ? {} : { knownAs: f.prKey }),
      inTransaction: ({ previous, tx }) => {
        appended = eventsTx(tx).append(deriveEvents({ sourceId, previous: previous?.detail, next: detail, me, backfill })).inserted;
        // A cached PR that closed: its final state, from the detail fetched for this change, is kept once (History reads it and never polls);
        // one that is open again loses the row. A PR sync never saw open leaves no row, and a change after the close does not write it again.
        if (previous !== undefined && previous.detail.state === 'open' && detail.state !== 'open') {
          closedTx(tx).put(closedPrRowOf({ source, detail, me: me.map((m) => m.platformUserId), now: now() }));
        } else if (previous !== undefined && previous.detail.state !== 'open' && detail.state === 'open') {
          closedTx(tx).remove(source.ownerId, detail.prKey);
        }
      },
    });
    return appended;
  }

  /** What to fetch: every PR that changed since the cursor, and every PR a search finds that is not cached yet, oldest change first. */
  async function listFetches(reads: ConnectorReads, ref: SourceRef, scopes: readonly string[], readOptions: ReadOptions, since: number | undefined, signal: AbortSignal, accountId: string | undefined, readInFull: readonly string[] = [], retry: readonly Fetch[] = []): Promise<Fetch[]> {
    const wanted = new Map<PrKey, Fetch>();
    if (scopes.length === 0) return [];
    const hints = async (from: readonly string[], cursor: number | undefined): Promise<void> => {
      for await (const hint of reads.changeSource(ref, from, cursor, readOptions).poll(signal)) {
        if (hint.prKey === undefined) continue;
        const at = hint.platformAt ?? 0;
        const known = wanted.get(hint.prKey);
        wanted.set(hint.prKey, { prKey: hint.prKey, at: Math.max(at, known?.at ?? 0), reasons: [] });
      }
    };
    await hints(scopes, since);
    for (const r of retry) if (!wanted.has(r.prKey)) wanted.set(r.prKey, r);
    // Repos included again: their open PRs without the cursor, whatever the cursor says.
    if (readInFull.length > 0 && since !== undefined) await hints(readInFull, undefined);
    if (accountId !== undefined) {
      const found = new Map<PrKey, { reasons: Set<InvolvementReason>; at: number }>();
      for await (const hit of reads.involvement(ref, scopes, signal, readOptions)) {
        const entry = found.get(hit.prKey) ?? { reasons: new Set<InvolvementReason>(), at: 0 };
        for (const r of hit.reasons) entry.reasons.add(r);
        entry.at = Math.max(entry.at, hit.updatedAt);
        found.set(hit.prKey, entry);
      }
      for (const [prKey, entry] of found) {
        const reasons = [...entry.reasons];
        const hinted = wanted.get(prKey);
        if (hinted !== undefined) wanted.set(prKey, { ...hinted, reasons });
        else if ((await cache.get(prKey)) === undefined) wanted.set(prKey, { prKey, at: entry.at, reasons });
        else await cache.recordInvolvement(accountId, [{ prKey, reasons }]);
      }
    }
    return [...wanted.values()].sort((a, b) => a.at - b.at || (a.prKey < b.prKey ? -1 : 1));
  }

  return { run };
}

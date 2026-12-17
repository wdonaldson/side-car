import type { RateBudgetRow, SyncCursorRow, SyncCycleRow, SyncStateStore } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

interface RawCursor { source_id: string; scope_key: string; kind: string; cursor_at: number | null; cursor_token: string | null; last_full_at: number | null; overlap_ms: number }
interface RawBudget { source_id: string; limit_total: number; remaining: number; used: number; reset_at: number; resume_at: number | null; observed_at: number; kind: string }
interface RawCycle {
  id: string; source_id: string; started_at: number; finished_at: number | null; state: string; partial_reason: string | null;
  resume_at: number | null; prs_changed: number; events: number; api_calls: number; rate_remaining: number | null; trigger: string; correlation_id: string;
}

const toCycle = (r: RawCycle): SyncCycleRow => ({
  id: r.id, sourceId: r.source_id, startedAt: r.started_at, finishedAt: r.finished_at, state: r.state as SyncCycleRow['state'],
  partialReason: r.partial_reason, resumeAt: r.resume_at, prsChanged: r.prs_changed, events: r.events, apiCalls: r.api_calls,
  rateRemaining: r.rate_remaining, trigger: r.trigger as SyncCycleRow['trigger'], correlationId: r.correlation_id,
});

const CYCLE_COLUMNS = `id, source_id, started_at, finished_at, state, partial_reason, resume_at, prs_changed, events, api_calls, rate_remaining, "trigger" AS trigger, correlation_id`;

/**
 * `sync_cursor`, `rate_budget` and `sync_cycle` (owner: sync): where each source's reads resume, what its rate limit says,
 * and what each cycle did. Synchronous underneath, so a call inside the job queue's transaction is part of it.
 */
export function createSqliteSyncStateStore(deps: { db: Database.Database }): SyncStateStore {
  return promisified<SyncStateStore>(createSqliteSyncStateTx(deps));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteSyncStateTx(deps: { db: Database.Database }): Sync<SyncStateStore> {
  const { db } = deps;
  const getCursor = db.prepare('SELECT * FROM sync_cursor WHERE source_id = ? AND scope_key = ? AND kind = ?');
  const putCursor = db.prepare(
    `INSERT INTO sync_cursor (source_id, scope_key, kind, cursor_at, cursor_token, last_full_at, overlap_ms)
     VALUES (@sourceId, @scopeKey, @kind, @cursorAt, @cursorToken, @lastFullAt, @overlapMs)
     ON CONFLICT (source_id, scope_key, kind) DO UPDATE SET cursor_at = excluded.cursor_at, cursor_token = excluded.cursor_token,
       last_full_at = excluded.last_full_at, overlap_ms = excluded.overlap_ms`,
  );
  const clearScope = db.prepare('DELETE FROM sync_cursor WHERE source_id = ? AND scope_key = ?');
  const clearSource = db.prepare('DELETE FROM sync_cursor WHERE source_id = ?');
  const getBudget = db.prepare('SELECT * FROM rate_budget WHERE source_id = ?');
  const putBudget = db.prepare(
    `INSERT INTO rate_budget (source_id, limit_total, remaining, used, reset_at, resume_at, observed_at, kind)
     VALUES (@sourceId, @limit, @remaining, @used, @resetAt, @resumeAt, @observedAt, @kind)
     ON CONFLICT (source_id) DO UPDATE SET limit_total = excluded.limit_total, remaining = excluded.remaining, used = excluded.used,
       reset_at = excluded.reset_at, resume_at = excluded.resume_at, observed_at = excluded.observed_at, kind = excluded.kind`,
  );
  const startCycle = db.prepare(
    `INSERT INTO sync_cycle (id, source_id, started_at, finished_at, state, partial_reason, resume_at, prs_changed, events, api_calls, rate_remaining, "trigger", correlation_id)
     VALUES (@id, @sourceId, @startedAt, @finishedAt, @state, @partialReason, @resumeAt, @prsChanged, @events, @apiCalls, @rateRemaining, @trigger, @correlationId)`,
  );
  const cycleById = db.prepare(`SELECT ${CYCLE_COLUMNS} FROM sync_cycle WHERE id = ?`);
  const latest = db.prepare(`SELECT ${CYCLE_COLUMNS} FROM sync_cycle WHERE source_id = ? ORDER BY started_at DESC, id DESC LIMIT 1`);
  const latestOk = db.prepare(`SELECT ${CYCLE_COLUMNS} FROM sync_cycle WHERE source_id = ? AND state = 'ok' ORDER BY finished_at DESC, id DESC LIMIT 1`);
  const recent = db.prepare(`SELECT ${CYCLE_COLUMNS} FROM sync_cycle WHERE source_id = ? ORDER BY started_at DESC, id DESC LIMIT ?`);
  const pruneCycles = db.prepare("DELETE FROM sync_cycle WHERE started_at < ? AND state <> 'running'");

  const finish = db.transaction((id: string, patch: Partial<SyncCycleRow>) => {
    const r = cycleById.get(id) as RawCycle | undefined;
    if (r === undefined) throw new Error(`sync cycle ${id} does not exist`);
    const merged = { ...toCycle(r), ...patch, id, sourceId: r.source_id };
    db.prepare(
      `UPDATE sync_cycle SET started_at = @startedAt, finished_at = @finishedAt, state = @state, partial_reason = @partialReason,
         resume_at = @resumeAt, prs_changed = @prsChanged, events = @events, api_calls = @apiCalls, rate_remaining = @rateRemaining,
         "trigger" = @trigger, correlation_id = @correlationId WHERE id = @id`,
    ).run(merged);
  });

  const one = (r: RawCycle | undefined): SyncCycleRow | undefined => (r === undefined ? undefined : toCycle(r));

  return {
    getCursor: (sourceId, scopeKey, kind) => {
      const r = getCursor.get(sourceId, scopeKey, kind) as RawCursor | undefined;
      if (r === undefined) return undefined;
      const row: SyncCursorRow = {
        sourceId: r.source_id, scopeKey: r.scope_key, kind: r.kind, cursorAt: r.cursor_at, cursorToken: r.cursor_token,
        lastFullAt: r.last_full_at, overlapMs: r.overlap_ms,
      };
      return row;
    },
    putCursor: (row) => void putCursor.run(row),
    clearCursors: (sourceId, scopeKey) => {
      if (scopeKey === undefined) clearSource.run(sourceId);
      else clearScope.run(sourceId, scopeKey);
    },
    getBudget: (sourceId) => {
      const r = getBudget.get(sourceId) as RawBudget | undefined;
      if (r === undefined) return undefined;
      const row: RateBudgetRow = {
        sourceId: r.source_id, limit: r.limit_total, remaining: r.remaining, used: r.used, resetAt: r.reset_at, resumeAt: r.resume_at,
        observedAt: r.observed_at, kind: r.kind as RateBudgetRow['kind'],
      };
      return row;
    },
    putBudget: (row) => void putBudget.run(row),
    startCycle: (row) => void startCycle.run(row),
    finishCycle: (id, patch) => finish(id, patch),
    cycle: (id) => one(cycleById.get(id) as RawCycle | undefined),
    latestCycle: (sourceId) => one(latest.get(sourceId) as RawCycle | undefined),
    latestOkCycle: (sourceId) => one(latestOk.get(sourceId) as RawCycle | undefined),
    recentCycles: (sourceId, limit) => (recent.all(sourceId, Math.max(0, Math.floor(limit))) as RawCycle[]).map(toCycle),
    pruneCycles: (before) => pruneCycles.run(before).changes,
  };
}

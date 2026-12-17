import type { ChangeEvent } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { assertEvent, type EventLogDeps, type EventLogStore } from '../domain/event-log.js';
import { promisified, type Sync } from './as-promise.js';

interface Raw {
  seq: number; id: string; source_id: string; event_key: string; kind: string; pr_key: string | null;
  platform_at: number | null; ingested_at: number; backfill: number; payload: string;
}

const toEvent = (r: Raw): ChangeEvent => ({
  seq: r.seq, id: r.id as ChangeEvent['id'], sourceId: r.source_id, eventKey: r.event_key, kind: r.kind as ChangeEvent['kind'],
  ...(r.pr_key === null ? {} : { prKey: r.pr_key as NonNullable<ChangeEvent['prKey']> }),
  ...(r.platform_at === null ? {} : { platformAt: r.platform_at }),
  ingestedAt: r.ingested_at, backfill: r.backfill === 1, payload: JSON.parse(r.payload) as ChangeEvent['payload'],
});

/** Where the highest seq ever assigned is kept, so pruning the newest rows never lets a seq be reused (no autoincrement: ADR-0010). */
const SEQ_KEY = 'change_event.last_seq';

/**
 * The event log over `change_event` and `consumer_cursor`. A batch is one transaction. `seq` is assigned here, in order,
 * from a counter in `meta`; a duplicate `(source_id, event_key)` does nothing and takes no seq. The writes are synchronous
 * underneath, so an append made on the job queue's connection inside its transaction becomes part of it.
 */
export function createSqliteEventLog(deps: EventLogDeps & { db: Database.Database }): EventLogStore {
  return promisified<EventLogStore>(createSqliteEventLogTx(deps));
}

/** The same log, synchronous: what a unit of work hands out, so an append joins the unit's transaction. */
export function createSqliteEventLogTx(deps: EventLogDeps & { db: Database.Database }): Sync<EventLogStore> {
  const { db } = deps;
  const readCounter = db.prepare('SELECT value FROM meta WHERE key = ?');
  const maxSeq = db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM change_event');
  const writeCounter = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
  const insert = db.prepare(
    `INSERT INTO change_event (seq, id, source_id, event_key, kind, pr_key, platform_at, ingested_at, backfill, payload)
     VALUES (@seq, @id, @sourceId, @eventKey, @kind, @prKey, @platformAt, @ingestedAt, @backfill, @payload)
     ON CONFLICT (source_id, event_key) DO NOTHING`,
  );
  const readAfter = db.prepare('SELECT * FROM change_event WHERE seq > ? ORDER BY seq LIMIT ?');
  const getCursor = db.prepare('SELECT seq FROM consumer_cursor WHERE name = ?');
  const setCursor = db.prepare('INSERT INTO consumer_cursor (name, seq, updated_at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET seq = excluded.seq, updated_at = excluded.updated_at');
  const prune = db.prepare('DELETE FROM change_event WHERE ingested_at < ?');

  const last = (): number => {
    const stored = (readCounter.get(SEQ_KEY) as { value: string } | undefined)?.value;
    return Math.max(stored === undefined ? 0 : Number(stored), (maxSeq.get() as { m: number }).m);
  };
  const append = db.transaction((batch: Parameters<EventLogStore['append']>[0]) => {
    batch.forEach(assertEvent);
    let seq = last();
    let inserted = 0;
    for (const e of batch) {
      const r = insert.run({
        seq: seq + 1, id: deps.ulid(), sourceId: e.sourceId, eventKey: e.eventKey, kind: e.kind, prKey: e.prKey ?? null,
        platformAt: e.platformAt ?? null, ingestedAt: deps.now(), backfill: e.backfill ? 1 : 0, payload: JSON.stringify(e.payload),
      });
      if (r.changes === 1) {
        seq += 1;
        inserted += 1;
      }
    }
    if (inserted > 0) writeCounter.run(SEQ_KEY, String(seq));
    return { inserted, duplicates: batch.length - inserted };
  });

  return {
    append: (batch) => append(batch),
    readAfter: (seq, limit) => (readAfter.all(seq, Math.max(0, Math.floor(limit))) as Raw[]).map(toEvent),
    lastSeq: () => last(),
    cursor: (name) => (getCursor.get(name) as { seq: number } | undefined)?.seq ?? 0,
    advance: (name, seq) => {
      if (seq > last()) throw new RangeError(`cursor ${name}: seq ${seq} is past the end of the log (${last()})`);
      const now = (getCursor.get(name) as { seq: number } | undefined)?.seq ?? 0;
      if (seq > now) setCursor.run(name, seq, deps.now());
    },
    reset: (name, seq) => {
      if (!Number.isInteger(seq) || seq < 0 || seq > last()) throw new RangeError(`cursor ${name}: seq ${seq} is outside 0..${last()}`);
      setCursor.run(name, seq, deps.now());
    },
    prune: (before) => prune.run(before).changes,
  };
}

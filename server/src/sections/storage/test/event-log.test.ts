import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryEventLog } from '../adapters/memory-event-log.js';
import { openMemoryStorage } from '../adapters/memory-storage.js';
import { openStorage } from '../adapters/migration-runner.js';
import { createSqliteEventLog } from '../adapters/sqlite-event-log.js';
import { pruneEvents } from '../domain/event-log.js';
import { createUlids } from '../domain/ulid.js';
import { MIGRATIONS } from '../migrations/index.js';
import { DAY, T0, eventLogSuite, ev, type Harness } from './event-log.suite.js';

// F01 T005: the change-event log (ADR-0011) over SQLite and in memory, one suite for both, then what only SQLite can show.

function memory(): Harness {
  let now = T0;
  return { log: createMemoryEventLog({ now: () => now, ulid: createUlids({ now: () => now }) }), setNow: (at) => (now = at) };
}
function sqlite(): Harness {
  let now = T0;
  const db = openMemoryStorage();
  return { log: createSqliteEventLog({ db, now: () => now, ulid: createUlids({ now: () => now }) }), setNow: (at) => (now = at) };
}

eventLogSuite('in memory', memory);
eventLogSuite('SQLite', sqlite);

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

describe('the change_event and consumer_cursor tables', () => {
  it('are created by migration 5, owned by storage, after the settings tables', () => {
    expect(MIGRATIONS.map((m) => [m.version, m.section]).slice(-1)).toEqual([[5, 'storage']]);
    const db = openMemoryStorage();
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(['change_event', 'consumer_cursor']));
  });

  it('refuse a second row for the same source and key, whoever writes it (UNIQUE (source_id, event_key))', () => {
    const db = openMemoryStorage();
    const insert = db.prepare("INSERT INTO change_event (seq, id, source_id, event_key, kind, ingested_at, backfill, payload) VALUES (?, ?, 's', 'k', 'pr.updated', 1, 0, '{}')");
    insert.run(1, 'a');
    expect(() => insert.run(2, 'b')).toThrow(/UNIQUE/);
  });

  it('keep the log and the cursors across a restart: ids, seq and cursor continue', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-events-'));
    dirs.push(dir);
    const open = async (): ReturnType<typeof openStorage> => openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => T0 });
    const first = await open();
    const log1 = createSqliteEventLog({ db: first.db, now: () => T0, ulid: createUlids({ now: () => T0 }) });
    await log1.append([ev('a'), ev('b')]);
    await log1.advance('facts', 1);
    first.db.close();

    const second = await open();
    const log2 = createSqliteEventLog({ db: second.db, now: () => T0 + 1, ulid: createUlids({ now: () => T0 + 1 }) });
    expect(await log2.cursor('facts')).toBe(1);
    expect((await log2.readAfter(await log2.cursor('facts'), 10)).map((e) => e.eventKey)).toEqual(['b']);
    expect(await log2.append([ev('a'), ev('c')])).toEqual({ inserted: 1, duplicates: 1 });
    expect((await log2.readAfter(0, 10)).map((e) => e.seq)).toEqual([1, 2, 3]);
    second.db.close();
  });

  it('keeps the seq counter in meta, so pruning everything and restarting still does not reuse a seq', async () => {
    const db = openMemoryStorage();
    const make = (): ReturnType<typeof createSqliteEventLog> => createSqliteEventLog({ db, now: () => T0, ulid: createUlids({ now: () => T0 }) });
    await make().append([ev('a'), ev('b')]);
    await make().prune(T0 + 1);
    expect(await make().lastSeq()).toBe(2);
    await make().append([ev('c')]);
    expect((await make().readAfter(0, 10)).map((e) => e.seq)).toEqual([3]);
  });

  it('does not log or store anything but ids and flags', async () => {
    const db = openMemoryStorage();
    const log = createSqliteEventLog({ db, now: () => T0, ulid: createUlids({ now: () => T0 }) });
    await log.append([ev('a', { payload: { prId: 'PR_1', draft: false } })]);
    expect((db.prepare('SELECT payload FROM change_event').get() as { payload: string }).payload).toBe('{"prId":"PR_1","draft":false}');
  });
});

describe('the retention prune', () => {
  it('removes events older than the retention days, as of now, and says how many', async () => {
    const h = memory();
    h.setNow(T0 - 120 * DAY);
    await h.log.append([ev('old')]);
    h.setNow(T0 - 30 * DAY);
    await h.log.append([ev('recent')]);
    h.setNow(T0);
    const removed = await pruneEvents({ log: h.log, now: () => T0, retentionDays: () => Promise.resolve(90) });
    expect(removed).toBe(1);
    expect((await h.log.readAfter(0, 10)).map((e) => e.eventKey)).toEqual(['recent']);
  });

  it('keeps everything when the retention is longer than the log, and rejects a retention that is not a positive whole number of days', async () => {
    const h = memory();
    await h.log.append([ev('a')]);
    expect(await pruneEvents({ log: h.log, now: () => T0 + 1000 * DAY, retentionDays: () => Promise.resolve(5000) })).toBe(0);
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      await expect(pruneEvents({ log: h.log, now: () => T0, retentionDays: () => Promise.resolve(bad) })).rejects.toThrow(RangeError);
    }
    expect(await h.log.lastSeq()).toBe(1);
  });
});

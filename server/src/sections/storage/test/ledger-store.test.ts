import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LedgerStore, NewLedgerEntry, Principal, Ulid } from '@prdash/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { LeaseLostError, createJobQueue } from '../domain/job-queue.js';
import { createSqliteJobStore } from '../adapters/sqlite-job-store.js';
import { createSqliteLedgerStore } from '../adapters/sqlite-ledger-store.js';
import { openMemoryStorage, type Db } from '../adapters/memory-storage.js';
import { openStorage } from '../adapters/migration-runner.js';
import { createUlids } from '../domain/ulid.js';
import { MIGRATIONS } from '../migrations/index.js';

// The `cost_ledger` table and its adapter (#179, ADR-0015). The ledger's own behaviour is proved over this store
// by agent-runner/test/cost-ledger.test.ts; this file covers what is specific to SQLite.

const T0 = Date.parse('2026-03-02T10:00:00Z');
const OWNER = '01HZZZZZZZZZZZZZZZZZZZZZZZ';
const who: Principal = { id: OWNER as Ulid, kind: 'local' };
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const entry = (over: Partial<NewLedgerEntry> = {}): NewLedgerEntry => ({
  ownerId: OWNER, at: T0, runId: 'run-1', kind: 'reserve', micros: 1_500_000,
  scopeKeys: ['global', 'source:gh', 'project:gh/web', 'repo:contoso/web-app'],
  prKey: 'contoso/web-app#101', billing: 'api-key', trigger: 'unattended', ...over,
});

function make(): { db: Db; store: LedgerStore } {
  const db = openMemoryStorage();
  return { db, store: createSqliteLedgerStore({ db, ulid: createUlids({ now: () => T0 }), localDay: dayOf }) };
}

describe('the cost_ledger table', () => {
  it('is created by migration 2, tagged for agent-runner, on top of the storage tables', () => {
    expect(MIGRATIONS.slice(0, 6).map((m) => [m.version, m.section])).toEqual([[1, 'storage'], [2, 'agent-runner'], [3, 'activity'], [4, 'settings'], [5, 'storage'], [6, 'sync']]);
  });

  it('upgrades an existing version 1 database, with a verified backup, and keeps its data', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-ledger-up-'));
    dirs.push(dir);
    const first = await openStorage({ dataDir: dir, migrations: MIGRATIONS.slice(0, 1), appVersion: '0.0.1', now: () => T0 });
    first.db.close();
    const up = await openStorage({ dataDir: dir, migrations: MIGRATIONS.slice(0, 2), appVersion: '0.0.2', now: () => T0 + 1 });
    expect([up.from, up.to]).toEqual([1, 2]);
    expect(up.backupPath).toMatch(/prdash-1-2-/);
    expect(up.db.prepare("SELECT name FROM sqlite_master WHERE name = 'cost_ledger'").get()).toBeTruthy();
    up.db.close();
  });

  it('keeps the data-model columns, plus pr_key, trigger, note and resets_at, with the scope path derived from the scope keys', () => {
    const { db, store } = make();
    store.atomically((tx) => tx.append(entry()));
    const row = db.prepare('SELECT * FROM cost_ledger').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      owner_id: OWNER, run_id: 'run-1', kind: 'reserve', micros: 1_500_000, billing_src: 'api-key',
      scope_path: 'global > source:gh > project:gh/web > repo:contoso/web-app',
      local_day: '2026-03-02', created_at: T0, pr_key: 'contoso/web-app#101', trigger: 'unattended', note: null, resets_at: null,
    });
    expect(String(row['id'])).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('answers a spend question by scope prefix and day, on its index', () => {
    const { db, store } = make();
    store.atomically((tx) => {
      tx.append(entry({ runId: 'a', micros: 100 }));
      tx.append(entry({ runId: 'b', micros: 200, scopeKeys: ['global', 'source:gh', 'repo:contoso/api'] }));
      tx.append(entry({ runId: 'c', micros: 400, scopeKeys: ['global', 'source:ado', 'repo:fabrikam/x'] }));
    });
    const sum = (prefix: string): number =>
      (db.prepare("SELECT SUM(micros) AS s FROM cost_ledger WHERE local_day = ? AND substr(scope_path, 1, length(?)) = ?").get('2026-03-02', prefix, prefix) as { s: number }).s;
    expect(sum('global > source:gh')).toBe(300);
    expect(sum('global > source:ado')).toBe(400);
    expect(sum('global')).toBe(700);
  });

  it('reads rows back in order with the same fields, including a plan-limit event with an unknown reset', () => {
    const { store } = make();
    store.atomically((tx) => {
      tx.append(entry());
      tx.append(entry({ runId: '', kind: 'adjust', note: 'plan-limit', micros: 0, resetsAt: null, scopeKeys: ['global'], prKey: '', billing: 'subscription' }));
      tx.append(entry({ runId: '', kind: 'adjust', note: 'plan-limit', micros: 0, resetsAt: T0 + 5000, scopeKeys: ['global'], prKey: '', billing: 'subscription', at: T0 + 1 }));
      tx.append(entry({ runId: 'run-1', kind: 'adjust', note: 'lost', at: T0 + 2 }));
    });
    const rows = store.read((tx) => tx.entries());
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4]);
    expect(rows[0]).toEqual({ ...entry(), seq: 1 });
    expect(rows[1]).toMatchObject({ note: 'plan-limit', resetsAt: null, scopeKeys: ['global'] });
    expect(rows[2]?.resetsAt).toBe(T0 + 5000);
    expect(rows[3]).toMatchObject({ note: 'lost' });
    expect('resetsAt' in (rows[0] as object)).toBe(false);
  });

  it('is append-only through its port: no row can be changed from a read', () => {
    const { store } = make();
    store.atomically((tx) => tx.append(entry()));
    const rows = store.read((tx) => tx.entries());
    (rows[0] as { micros: number }).micros = 1;
    expect(store.read((tx) => tx.entries())[0]?.micros).toBe(1_500_000);
  });
});

describe('a ledger write and the job state change in one transaction', () => {
  function rig() {
    const db = openMemoryStorage();
    const clock = { now: T0 };
    const ulid = createUlids({ now: () => clock.now });
    const queue = createJobQueue({ store: createSqliteJobStore(db), now: () => clock.now, ulid });
    const ledger = createSqliteLedgerStore({ db, ulid, localDay: dayOf });
    const rows = (): string[] => ledger.read((tx) => tx.entries()).map((r) => `${r.runId}:${r.kind}`);
    return { db, queue, ledger, clock, rows };
  }

  it('keeps a reservation made while leasing only if the job is leased, and drops both if the lease fails', async () => {
    const { queue, ledger, rows } = rig();
    const job = await queue.enqueue('review.run', 1, {}, who);
    await expect(
      queue.lease(['review.run'], 'w', 60_000, (j) => {
        ledger.atomically((tx) => tx.append(entry({ runId: j.id })));
        throw new Error('crash between reserve and lease');
      }),
    ).rejects.toThrow('crash');
    expect(rows()).toEqual([]);
    expect((await queue.get(job.id))?.state).toBe('queued');

    const l = await queue.lease(['review.run'], 'w', 60_000, (j) => {
      ledger.atomically((tx) => tx.append(entry({ runId: j.id })));
      return { run: true };
    });
    expect(l?.job.id).toBe(job.id);
    expect(rows()).toEqual([`${job.id}:reserve`]);
  });

  it('settles and completes together: a settle that fails leaves the job running, a lost lease leaves no settle', async () => {
    const { queue, ledger, clock, rows } = rig();
    const job = await queue.enqueue('review.run', 1, {}, who);
    const l = await queue.lease(['review.run'], 'w', 60_000);
    const settle = (): void => void ledger.atomically((tx) => tx.append(entry({ runId: job.id, kind: 'settle', micros: 900_000 })));

    await expect(l?.complete(undefined, () => { settle(); throw new Error('after settle'); })).rejects.toThrow('after settle');
    expect(rows()).toEqual([]); // the settle was rolled back with the state change
    expect((await queue.get(job.id))?.state).toBe('running');

    clock.now += 61_000;
    await queue.recoverExpired('w2'); // the worker stalled; the job is requeued
    await expect(l?.complete(undefined, settle)).rejects.toBeInstanceOf(LeaseLostError);
    expect(rows()).toEqual([]);

    const again = await queue.lease(['review.run'], 'w2', 60_000);
    await again?.complete(undefined, settle);
    expect(rows()).toEqual([`${job.id}:settle`]);
    expect((await queue.get(job.id))?.state).toBe('succeeded');
  });
});

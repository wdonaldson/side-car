import type { ClosedPrRow, ClosedPrStore, FinalState, PrPlatform, PrSnapshot } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';

interface Raw {
  owner_id: string; pr_key: string; platform: string; repo: string; number: number; title: string; author: string;
  final_state: string; closed_at: number; url: string; fetched_at: number; snapshot: string;
}

const toRow = (r: Raw): ClosedPrRow => ({
  ownerId: r.owner_id, prKey: r.pr_key, platform: r.platform as PrPlatform, repo: r.repo, number: r.number, title: r.title, author: r.author,
  finalState: r.final_state as FinalState, closedAt: r.closed_at, url: r.url, fetchedAt: r.fetched_at, snapshot: JSON.parse(r.snapshot) as PrSnapshot,
});

/**
 * The closed-PR store over the `closed_pr` table (F02 US7, AC-F02-7.3): one row per (owner, PR), written once when the
 * PR closes and kept until it is reopened or retention removes it. The snapshot is stored as JSON text.
 */
export function createSqliteClosedPrStore(db: Database.Database): ClosedPrStore {
  return promisified<ClosedPrStore>(createSqliteClosedPrTx(db));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteClosedPrTx(db: Database.Database): Sync<ClosedPrStore> {
  const put = db.prepare(
    `INSERT OR REPLACE INTO closed_pr (owner_id, pr_key, platform, repo, number, title, author, final_state, closed_at, url, fetched_at, snapshot)
     VALUES (@ownerId, @prKey, @platform, @repo, @number, @title, @author, @finalState, @closedAt, @url, @fetchedAt, @snapshot)`,
  );
  const get = db.prepare('SELECT * FROM closed_pr WHERE owner_id = ? AND pr_key = ?');
  const list = db.prepare('SELECT * FROM closed_pr WHERE owner_id = ?');
  const remove = db.prepare('DELETE FROM closed_pr WHERE owner_id = ? AND pr_key = ?');
  const prune = db.prepare('DELETE FROM closed_pr WHERE owner_id = ? AND closed_at < ?');
  return {
    put: (row) => void put.run({ ...row, snapshot: JSON.stringify(row.snapshot) }),
    get: (ownerId, prKey) => {
      const r = get.get(ownerId, prKey) as Raw | undefined;
      return r === undefined ? undefined : toRow(r);
    },
    list: (ownerId) => (list.all(ownerId) as Raw[]).map(toRow),
    remove: (ownerId, prKey) => remove.run(ownerId, prKey).changes > 0,
    prune: (ownerId, before) => prune.run(ownerId, before).changes,
  };
}

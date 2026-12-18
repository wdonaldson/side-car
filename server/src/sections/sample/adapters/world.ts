import type { Db } from '../../storage/index.js';
import { openMemoryStorage } from '../../storage/index.js';
import { PACK_TABLES, SAMPLE_PRINCIPAL, alignedNow, rebase, type SamplePack } from '../domain/pack.js';

export interface SampleWorld {
  /** An in-memory database, never a file, holding the pack. Closed when the world is dropped. */
  readonly db: Db;
  /** The world's own clock: the pack's weekday and time of day, today, then moving with the real clock. */
  readonly now: () => number;
  /** How many PRs it holds, for the log. */
  readonly prs: number;
  close(): void;
}

/**
 * Builds the sample world: a second, in-memory database with every migration applied, the pack's rows in it with their times moved to
 * today by whole weeks, and a made-up principal. The real read services run over it unchanged (F18 T035). Nothing here touches a file.
 */
export function buildWorld(pack: SamplePack, realNow: () => number): SampleWorld {
  const db = openMemoryStorage();
  const start = alignedNow(pack.reference, realNow());
  const began = realNow();
  const tables = rebase(pack, start);
  db.pragma('foreign_keys = OFF');
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('principal_id', SAMPLE_PRINCIPAL);
  for (const name of PACK_TABLES) {
    const t = tables[name];
    if (t === undefined || t.rows.length === 0) continue;
    const insert = db.prepare(`INSERT OR REPLACE INTO ${name} (${t.columns.join(', ')}) VALUES (${t.columns.map(() => '?').join(', ')})`);
    for (const row of t.rows) insert.run(...row);
  }
  db.pragma('foreign_keys = ON');
  const prs = (db.prepare("SELECT count(*) AS n FROM pull_request WHERE state = 'open'").get() as { n: number }).n;
  return { db, now: () => start + (realNow() - began), prs, close: () => db.close() };
}

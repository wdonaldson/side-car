import type { JobState } from '@prdash/contracts';
import { HELD_STATES, OPEN_STATES, READY_STATES, type JobRow, type JobStore, type JobTx } from '../domain/job-store.js';

/** An in-memory job store for tests: copies in and out, and rolls back a transaction that throws. */
export function createMemoryJobStore(): JobStore {
  const rows = new Map<string, JobRow>();
  const copy = (r: JobRow): JobRow => ({ ...r });
  const isOpen = (s: JobState): boolean => OPEN_STATES.includes(s);

  const tx: JobTx = {
    insert(row) {
      if (rows.has(row.id)) throw new Error(`Job ${row.id} already exists.`);
      if (row.dedupeKey !== null && isOpen(row.state) && [...rows.values()].some((r) => r.dedupeKey === row.dedupeKey && isOpen(r.state))) {
        throw new Error(`UNIQUE constraint failed: job.dedupe_key (${row.dedupeKey})`);
      }
      rows.set(row.id, copy(row));
    },
    get: (id) => {
      const r = rows.get(id);
      return r && copy(r);
    },
    update(id, patch) {
      const r = rows.get(id);
      if (!r) throw new Error(`Unknown job ${id}.`);
      rows.set(id, { ...r, ...patch });
    },
    findOpenByDedupe: (key) => {
      const r = [...rows.values()].find((x) => x.dedupeKey === key && isOpen(x.state));
      return r && copy(r);
    },
    nextReady(kinds, now) {
      return tx.readyList(kinds, now, 1)[0];
    },
    readyList(kinds, now, limit) {
      return [...rows.values()]
        .filter((r) => READY_STATES.includes(r.state) && r.notBefore <= now && kinds.includes(r.kind))
        .sort((a, b) => a.priority - b.priority || a.notBefore - b.notBefore || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .slice(0, limit)
        .map(copy);
    },
    expiredLeases: (now) => [...rows.values()].filter((r) => HELD_STATES.includes(r.state) && r.leaseExpiresAt !== null && r.leaseExpiresAt <= now).map(copy),
    held: () => [...rows.values()].filter((r) => HELD_STATES.includes(r.state)).map(copy),
    openByDedupePrefix: (prefix) => [...rows.values()].filter((r) => isOpen(r.state) && r.dedupeKey?.startsWith(prefix) === true).map(copy),
    list: (f) =>
      [...rows.values()]
        .filter((r) => (f.state === undefined || r.state === f.state) && (f.kind === undefined || r.kind === f.kind))
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
        .map(copy),
  };

  return {
    immediate<T>(fn: (t: JobTx) => T): T {
      const snapshot = new Map([...rows].map(([k, v]) => [k, copy(v)]));
      try {
        return fn(tx);
      } catch (e) {
        rows.clear();
        for (const [k, v] of snapshot) rows.set(k, v);
        throw e;
      }
    },
    read: (fn) => fn(tx),
  };
}

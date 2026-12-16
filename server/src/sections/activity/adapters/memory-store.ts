import type { ActivityFilter, ActivityRow, ActivityStore } from '../domain/store.js';

/** An in-memory Activity store for tests and `dev:mock`: copies in and out, newest first. */
export function createMemoryActivityStore(): ActivityStore {
  const rows: ActivityRow[] = [];
  return {
    append(row) {
      if (rows.some((r) => r.id === row.id)) return Promise.reject(new Error(`activity entry ${row.id} already exists`));
      rows.push({ ...row });
      return Promise.resolve();
    },
    query(f: ActivityFilter) {
      const out = rows
        .map((row, order) => ({ row, order }))
        .filter(({ row: r }) => r.ownerId === f.ownerId)
        .filter(({ row: r }) => f.kinds === undefined || f.kinds.length === 0 || f.kinds.includes(r.kind))
        .filter(({ row: r }) => f.subject === undefined || r.subject === f.subject)
        .filter(({ row: r }) => (f.from === undefined || r.at >= f.from) && (f.to === undefined || r.at < f.to))
        .sort((a, b) => b.row.at - a.row.at || b.order - a.order)
        .slice(0, Math.max(0, f.limit))
        .map(({ row }) => ({ ...row }));
      return Promise.resolve(out);
    },
    prune(ownerId, cutoffs) {
      const keep = rows.filter((r) => r.ownerId !== ownerId || r.at >= (r.kind === 'post' ? cutoffs.postsBefore : cutoffs.before));
      const removed = rows.length - keep.length;
      rows.splice(0, rows.length, ...keep);
      return Promise.resolve(removed);
    },
  };
}

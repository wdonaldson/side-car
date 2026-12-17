import type { AppendResult, CriteriaHistoryStore, CriterionSeenRow, CriterionVersionRow } from '@prdash/contracts';

const key = (ownerId: string, criterionId: string, scopeKey: string): string => `${ownerId}\u0000${criterionId}\u0000${scopeKey}`;
const copy = <T>(v: T): T => structuredClone(v);

/** An in-memory criterion history for tests and `dev:mock`: copies in and out, append-only, with the same rules as the SQLite one. */
export function createMemoryCriteriaHistoryStore(): CriteriaHistoryStore {
  const versions = new Map<string, CriterionVersionRow[]>();
  const seen = new Map<string, CriterionSeenRow>();
  return {
    append(row, expectedLatest): Promise<AppendResult> {
      const k = key(row.ownerId, row.criterionId, row.scopeKey);
      const rows = versions.get(k) ?? [];
      const current = rows[rows.length - 1]?.version ?? 0;
      if (current !== expectedLatest) return Promise.resolve({ ok: false, reason: 'stale', latest: current });
      if ((row.action === 'restore') !== (row.restoredFrom !== null)) return Promise.reject(new Error('Only a restore names the version it restored from, and a restore must.'));
      const saved: CriterionVersionRow = copy({ ...row, version: current + 1 });
      versions.set(k, [...rows, saved]);
      return Promise.resolve({ ok: true, row: copy(saved) });
    },
    list: (ownerId, criterionId, scopeKey) => Promise.resolve(copy([...(versions.get(key(ownerId, criterionId, scopeKey)) ?? [])].reverse())),
    latest: (ownerId, criterionId, scopeKey) => Promise.resolve(copy((versions.get(key(ownerId, criterionId, scopeKey)) ?? []).at(-1))),
    seen: (ownerId, scopeKey) =>
      Promise.resolve(copy([...seen.values()].filter((r) => r.ownerId === ownerId && r.scopeKey === scopeKey).sort((a, b) => a.criterionId.localeCompare(b.criterionId)))),
    markSeen({ ownerId, scopeKey, criterionId, at, matched, version }) {
      const k = key(ownerId, criterionId, scopeKey);
      const before = seen.get(k);
      if (before === undefined) {
        seen.set(k, { ownerId, scopeKey, criterionId, firstEvaluatedAt: at, lastMatchedAt: matched ? at : null, version });
        return Promise.resolve(true);
      }
      const lastMatchedAt = matched ? Math.max(before.lastMatchedAt ?? 0, at) : before.lastMatchedAt;
      if (lastMatchedAt === before.lastMatchedAt && version === before.version) return Promise.resolve(false);
      seen.set(k, { ...before, lastMatchedAt, version });
      return Promise.resolve(true);
    },
  };
}

import { assertNoSecret } from '../../storage/index.js';
import type { CredentialRefRow, CredentialStatusRow, CredentialStore } from '../domain/store.js';

const copy = <T>(v: T): T => structuredClone(v);
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byScope = (a: CredentialRefRow, b: CredentialRefRow): number => compare(a.scopeRef, b.scopeRef) || compare(a.purpose, b.purpose);
/** A throw becomes a rejection, as in the SQLite adapter's async port. */
const run = <T>(fn: () => T): Promise<T> => {
  try {
    return Promise.resolve(fn());
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)));
  }
};

/** An in-memory credential store for tests and `dev:mock`: copies in and out, and keeps the same rules as the SQLite one. */
export function createMemoryCredentialStore(): CredentialStore {
  const refs = new Map<string, CredentialRefRow>();
  const statuses = new Map<string, CredentialStatusRow>();
  const holder = (ownerId: string, scopeRef: string, purpose: string): CredentialRefRow | undefined =>
    [...refs.values()].find((r) => r.ownerId === ownerId && r.scopeRef === scopeRef && r.purpose === purpose);

  return {
    put: (row) =>
      run(() => {
        assertNoSecret('credential_ref', row);
        if (row.locator.length > 1024) throw new Error('A locator is at most 1,024 characters.');
        const taken = holder(row.ownerId, row.scopeRef, row.purpose);
        if (taken !== undefined && taken.id !== row.id) return false;
        const before = refs.get(row.id);
        refs.set(row.id, copy({ ...row, createdAt: before?.createdAt ?? row.createdAt }));
        return true;
      }),
    get: (id) => Promise.resolve(copy(refs.get(id))),
    list: (ownerId) => Promise.resolve([...refs.values()].filter((r) => r.ownerId === ownerId).sort(byScope).map(copy)),
    forScope: (ownerId, scopeRef, purpose) => Promise.resolve(copy(holder(ownerId, scopeRef, purpose))),
    remove(id) {
      statuses.delete(id);
      return Promise.resolve(refs.delete(id));
    },

    putStatus: (row) =>
      run(() => {
        assertNoSecret('credential_status', row);
        if (!refs.has(row.credentialRefId)) throw new Error(`No credential ${row.credentialRefId}.`);
        statuses.set(row.credentialRefId, copy(row));
      }),
    status: (id) => Promise.resolve(copy(statuses.get(id))),
    statuses: (ownerId) =>
      Promise.resolve(
        [...statuses.values()]
          .map((s) => ({ s, r: refs.get(s.credentialRefId) }))
          .filter((x): x is { s: CredentialStatusRow; r: CredentialRefRow } => x.r !== undefined && x.r.ownerId === ownerId)
          .sort((x, y) => byScope(x.r, y.r))
          .map((x) => copy(x.s)),
      ),
  };
}

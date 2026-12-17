import type { CredentialRefRow, CredentialStatusRow, CredentialStore } from '@prdash/contracts';
import type Database from 'better-sqlite3';
import { promisified, type Sync } from './as-promise.js';
import { assertNoSecret } from './no-secret.js';

interface RawRef {
  id: string; owner_id: string; name: string; scope_ref: string; purpose: string; kind: string; locator: string; holder: string;
  expires_at: number | null; created_at: number; updated_at: number;
}
interface RawStatus {
  credential_ref_id: string; identity_login: string | null; identity_id: string | null; scopes: string | null; expires_at: number | null;
  perms_warning: string | null; perms_mode: string | null; last_test_at: number | null; last_result: string | null; last_result_detail: string | null;
  git_result: string | null; git_repo: string | null;
}

const toRef = (r: RawRef): CredentialRefRow => ({
  id: r.id, ownerId: r.owner_id, name: r.name, scopeRef: r.scope_ref, purpose: r.purpose as CredentialRefRow['purpose'], kind: r.kind as CredentialRefRow['kind'],
  locator: r.locator, holder: r.holder as CredentialRefRow['holder'], expiresAt: r.expires_at, createdAt: r.created_at, updatedAt: r.updated_at,
});
const toStatus = (r: RawStatus): CredentialStatusRow => ({
  credentialRefId: r.credential_ref_id, identityLogin: r.identity_login, identityId: r.identity_id,
  scopes: r.scopes === null ? null : (JSON.parse(r.scopes) as string[]), expiresAt: r.expires_at,
  permsWarning: r.perms_warning as CredentialStatusRow['permsWarning'], permsMode: r.perms_mode, lastTestAt: r.last_test_at,
  lastResult: r.last_result as CredentialStatusRow['lastResult'], lastResultDetail: r.last_result_detail,
  gitResult: r.git_result as CredentialStatusRow['gitResult'], gitRepo: r.git_repo,
});

const isUniqueViolation = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE';

/** Credential references and what their last test said, over `credential_ref` and `credential_status` (F12 T003). */
export function createSqliteCredentialStore(db: Database.Database): CredentialStore {
  return promisified<CredentialStore>(createSqliteCredentialTx(db));
}

/** The same store, synchronous: what a unit of work hands out, so its writes join the unit's transaction. */
export function createSqliteCredentialTx(db: Database.Database): Sync<CredentialStore> {
  const putRef = db.prepare(
    `INSERT INTO credential_ref (id, owner_id, name, scope_ref, purpose, kind, locator, holder, expires_at, created_at, updated_at)
     VALUES (@id, @ownerId, @name, @scopeRef, @purpose, @kind, @locator, @holder, @expiresAt, @createdAt, @updatedAt)
     ON CONFLICT (id) DO UPDATE SET owner_id = excluded.owner_id, name = excluded.name, scope_ref = excluded.scope_ref, purpose = excluded.purpose,
       kind = excluded.kind, locator = excluded.locator, holder = excluded.holder, expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
  );
  const getRef = db.prepare('SELECT * FROM credential_ref WHERE id = ?');
  const listRefs = db.prepare('SELECT * FROM credential_ref WHERE owner_id = ? ORDER BY scope_ref, purpose');
  const atScope = db.prepare('SELECT * FROM credential_ref WHERE owner_id = ? AND scope_ref = ? AND purpose = ?');
  const removeRef = db.prepare('DELETE FROM credential_ref WHERE id = ?');
  const putSt = db.prepare(
    `INSERT INTO credential_status (credential_ref_id, identity_login, identity_id, scopes, expires_at, perms_warning, perms_mode, last_test_at, last_result, last_result_detail, git_result, git_repo)
     VALUES (@credentialRefId, @identityLogin, @identityId, @scopes, @expiresAt, @permsWarning, @permsMode, @lastTestAt, @lastResult, @lastResultDetail, @gitResult, @gitRepo)
     ON CONFLICT (credential_ref_id) DO UPDATE SET identity_login = excluded.identity_login, identity_id = excluded.identity_id, scopes = excluded.scopes,
       expires_at = excluded.expires_at, perms_warning = excluded.perms_warning, perms_mode = excluded.perms_mode, last_test_at = excluded.last_test_at,
       last_result = excluded.last_result, last_result_detail = excluded.last_result_detail, git_result = excluded.git_result, git_repo = excluded.git_repo`,
  );
  const getSt = db.prepare('SELECT * FROM credential_status WHERE credential_ref_id = ?');
  const listSt = db.prepare('SELECT s.* FROM credential_status s JOIN credential_ref r ON r.id = s.credential_ref_id WHERE r.owner_id = ? ORDER BY r.scope_ref, r.purpose');

  return {
    put(row) {
      assertNoSecret('credential_ref', row);
      try {
        putRef.run(row);
        return true;
      } catch (e) {
        if (isUniqueViolation(e)) return false;
        throw e;
      }
    },
    get: (id) => {
      const r = getRef.get(id) as RawRef | undefined;
      return r === undefined ? undefined : toRef(r);
    },
    list: (ownerId) => (listRefs.all(ownerId) as RawRef[]).map(toRef),
    forScope: (ownerId, scopeRef, purpose) => {
      const r = atScope.get(ownerId, scopeRef, purpose) as RawRef | undefined;
      return r === undefined ? undefined : toRef(r);
    },
    remove: (id) => removeRef.run(id).changes > 0,

    putStatus(row) {
      assertNoSecret('credential_status', row);
      putSt.run({ ...row, scopes: row.scopes === null ? null : JSON.stringify(row.scopes) });
    },
    status: (id) => {
      const r = getSt.get(id) as RawStatus | undefined;
      return r === undefined ? undefined : toStatus(r);
    },
    statuses: (ownerId) => (listSt.all(ownerId) as RawStatus[]).map(toStatus),
  };
}

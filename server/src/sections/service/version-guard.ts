import { join } from 'node:path';
import type { Migration } from '@prdash/contracts';
import { NeedsMigrationError, NewerDatabaseError, readDatabaseVersions } from '../storage/index.js';

/**
 * Versions (ADR-0020): the app is semver, the database schema is an integer, and an older build never opens a database
 * a newer one has written. The check is read-only and runs before anything is drained, stopped, backed up or started.
 */

/** PM2 `stop_exit_codes` lists this, so a build that cannot open the database is stopped with its message in the log, not restarted in a loop. */
export const EXIT_DATABASE_VERSION = 78;

/** Whether `e` is the database being at the wrong schema for this build, either way round. */
export const isDatabaseVersionError = (e: unknown): e is NewerDatabaseError | NeedsMigrationError => e instanceof NewerDatabaseError || e instanceof NeedsMigrationError;

export interface Semver { major: number; minor: number; patch: number; pre: string[] }

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function parseSemver(text: string): Semver | undefined {
  const m = SEMVER.exec(text);
  if (m === null) return undefined;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] === undefined ? [] : m[4].split('.') };
}

const NUMERIC = /^\d+$/;

/** -1, 0 or 1 by the semver precedence rules (build metadata ignored); undefined when either side is not semver. */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | undefined {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (x === undefined || y === undefined) return undefined;
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (x[key] !== y[key]) return x[key] < y[key] ? -1 : 1;
  }
  // A release is newer than its own pre-releases; otherwise identifiers compare left to right.
  if (x.pre.length === 0 || y.pre.length === 0) return x.pre.length === y.pre.length ? 0 : x.pre.length === 0 ? 1 : -1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = NUMERIC.test(p);
    const qn = NUMERIC.test(q);
    if (pn && qn) return Number(p) < Number(q) ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export type DatabaseCheck =
  | { kind: 'new'; known: number }
  | { kind: 'current'; schema: number; known: number; lastOpenedBy?: string }
  | { kind: 'needs-migration'; schema: number; known: number; lastOpenedBy?: string }
  | { kind: 'newer'; schema: number; known: number; lastOpenedBy?: string };

export interface CheckDeps {
  dataDir: string;
  migrations: readonly Migration[];
  appVersion: string;
}

/** Compares the schema in `<dataDir>/review-queue.db` with the one this build knows. Never writes. */
export function checkDatabaseVersion(deps: CheckDeps): DatabaseCheck {
  const known = deps.migrations.length;
  const found = readDatabaseVersions(join(deps.dataDir, 'review-queue.db'));
  if (found === undefined) return { kind: 'new', known };
  const base = { schema: found.schema, known, ...(found.appVersion === undefined ? {} : { lastOpenedBy: found.appVersion }) };
  if (found.schema > known) return { kind: 'newer', ...base };
  return { kind: found.schema < known ? 'needs-migration' : 'current', ...base };
}

/** Throws the refusal an older build gives a newer database; the other kinds pass. */
export function assertNotNewer(check: DatabaseCheck): void {
  if (check.kind === 'newer') throw new NewerDatabaseError(check.schema, check.known, check.lastOpenedBy);
}

/** One or two plain lines for `prdash version` and `prdash status`. */
export function describeVersions(d: { appVersion: string; check: DatabaseCheck }): string {
  const head = `prdash ${d.appVersion}`;
  const c = d.check;
  if (c.kind === 'new') return `${head}; no database yet (it is created at schema ${c.known} the first time you run \`prdash start\`).`;
  if (c.kind === 'needs-migration') return `${head}; the database is at schema ${c.schema} and needs upgrading to schema ${c.known}. Run \`prdash upgrade\`.`;
  if (c.kind === 'newer') {
    return `${head}; the database is at schema ${c.schema}, which is newer than this build knows (${c.known})${c.lastOpenedBy === undefined ? '' : `; it was last opened by ${c.lastOpenedBy}`}. Install that version again, or run \`prdash rollback\`.`;
  }
  const newer = c.lastOpenedBy !== undefined && compareSemver(c.lastOpenedBy, d.appVersion) === 1;
  return `${head}; database schema ${c.schema} (current).${newer ? ` The database was last opened by ${c.lastOpenedBy}, which is newer than this build; the schema is the same, so it opens.` : ''}`;
}

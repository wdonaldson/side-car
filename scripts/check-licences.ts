/**
 * check:licences (#151, docs/practices/dependencies-and-licences.md). Fails when a dependency's licence is not allowed or
 * not known, in production or development, and lists every package that is allowed only with a note. It reads
 * package-lock.json, so it needs no install; a licence the lockfile lacks is read from the package folder when present.
 *
 *   tsx scripts/check-licences.ts
 *
 * The policy is the constants below, in step with the table in the document. A change to them is a policy change: it
 * needs the owner's approval and a line in the PR.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ALLOWED = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'CC0-1.0', 'Unlicense', 'BlueOak-1.0.0', 'Python-2.0'];
/** Allowed, but listed on every run: MPL-2.0 for unmodified use, CC-BY-4.0 for docs and data only. */
export const WITH_NOTE = ['MPL-2.0', 'CC-BY-4.0'];
/** Permissive licences outside the table, accepted for development-only packages (nothing ships), by the owner's approval. */
export const DEV_ONLY = ['MIT-0', 'PSF-2.0'];
/** PM2 and its own packages: AGPL-3.0, unmodified, started only by the launcher (ADR-0020). Nothing else may be AGPL. */
export const PM2_PACKAGES = /^(pm2|@pm2\/[^/]+)$/;
export const PM2_LICENCES = ['AGPL-3.0', 'AGPL-3.0-only', 'AGPL-3.0-or-later'];

export interface LockPackage {
  version?: string;
  license?: unknown;
  dev?: boolean;
  link?: boolean;
}
export interface Lockfile {
  packages: Record<string, LockPackage>;
}
export interface Dep {
  name: string;
  version: string;
  path: string;
  dev: boolean;
  licence: string | undefined;
}
export type Class = 'allowed' | 'note' | 'denied';

/** SPDX look-alikes that name an allowed licence; anything else not in a list stays unknown. */
const ALIASES: Record<string, string> = { 'Apache-2': 'Apache-2.0' };

/**
 * The licence text of a `license` or `licenses` value. Old packages write an object or an array of them
 * (`[{type: 'Public Domain'}, {type: 'MIT'}]`): several entries are alternatives, so they read as `OR`.
 */
export function licenceOf(value: unknown): string | undefined {
  const one = (v: unknown): string | undefined => {
    if (typeof v === 'string') return v.trim() === '' ? undefined : v.trim();
    if (typeof v === 'object' && v !== null && typeof (v as { type?: unknown }).type === 'string') return one((v as { type: string }).type);
    return undefined;
  };
  if (Array.isArray(value)) {
    // A name with spaces ('Public Domain') becomes one token, which is not in any list.
    const parts = value.map(one).filter((x): x is string => x !== undefined).map((x) => (/[()]|\b(AND|OR)\b/.test(x) ? x : x.replace(/\s+/g, '-')));
    return parts.length === 0 ? undefined : parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})`;
  }
  return one(value);
}

/** Dependencies from the lockfile: every `node_modules/...` entry that is not a link to one of our workspaces. */
export function packagesOf(lock: Lockfile, readLicence?: (path: string) => string | undefined): Dep[] {
  const out: Dep[] = [];
  for (const [path, p] of Object.entries(lock.packages)) {
    const at = path.lastIndexOf('node_modules/');
    if (path === '' || at < 0 || p.link === true) continue;
    const licence = licenceOf(p.license) ?? licenceOf((p as { licenses?: unknown }).licenses) ?? readLicence?.(path);
    out.push({ name: path.slice(at + 'node_modules/'.length), version: p.version ?? '?', path, dev: p.dev === true, licence });
  }
  return out;
}

const RANK: Record<Class, number> = { allowed: 0, note: 1, denied: 2 };

function single(id: string, dep: { name: string; dev: boolean }): Class {
  if (ALLOWED.includes(id)) return 'allowed';
  if (WITH_NOTE.includes(id)) return 'note';
  if (DEV_ONLY.includes(id) && dep.dev) return 'note';
  if (PM2_LICENCES.includes(id) && PM2_PACKAGES.test(dep.name)) return 'note';
  return 'denied';
}

/** Evaluates an SPDX expression: OR takes the better side, AND the worse, WITH exceptions are ignored. Malformed means denied. */
export function classify(licence: string | undefined, dep: { name: string; dev: boolean }): Class {
  if (licence === undefined || licence.trim() === '') return 'denied';
  const tokens = licence.replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split(/\s+/).filter((t) => t !== '');
  let i = 0;
  const parseOr = (): Class => {
    let best = parseAnd();
    while (tokens[i] === 'OR') {
      i += 1;
      const next = parseAnd();
      if (RANK[next] < RANK[best]) best = next;
    }
    return best;
  };
  const parseAnd = (): Class => {
    let worst = parseAtom();
    while (tokens[i] === 'AND') {
      i += 1;
      const next = parseAtom();
      if (RANK[next] > RANK[worst]) worst = next;
    }
    return worst;
  };
  const parseAtom = (): Class => {
    const t = tokens[i];
    if (t === undefined || t === ')' || t === 'AND' || t === 'OR' || t === 'WITH') throw new Error('bad expression');
    i += 1;
    if (t === '(') {
      const inner = parseOr();
      if (tokens[i] !== ')') throw new Error('unbalanced');
      i += 1;
      return inner;
    }
    if (tokens[i] === 'WITH') i += 2;
    return single(ALIASES[t] ?? t, dep);
  };
  try {
    const result = parseOr();
    return i === tokens.length ? result : 'denied';
  } catch {
    return 'denied';
  }
}

export interface Result {
  problems: string[];
  notes: string[];
  counts: { production: number; development: number; byLicence: Record<string, number> };
}

const label = (d: Dep): string => `${d.name}@${d.version} (${d.dev ? 'development' : 'production'})`;

export function checkLicences(lock: Lockfile, readLicence?: (path: string) => string | undefined): Result {
  const deps = packagesOf(lock, readLicence);
  const problems: string[] = [];
  const notes: string[] = [];
  const byLicence: Record<string, number> = {};
  for (const d of deps) {
    byLicence[d.licence ?? 'unknown'] = (byLicence[d.licence ?? 'unknown'] ?? 0) + 1;
    const c = classify(d.licence, d);
    if (c === 'denied') problems.push(`${label(d)}: ${d.licence === undefined || d.licence === '' ? 'no licence is declared (unknown is not allowed).' : `${d.licence} is not allowed.`}`);
    if (c === 'note' && !ALLOWED.includes(d.licence ?? '')) notes.push(`${label(d)}: ${d.licence}`);
  }
  const counts = {
    production: deps.filter((d) => !d.dev).length,
    development: deps.filter((d) => d.dev).length,
    byLicence: Object.fromEntries(Object.entries(byLicence).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))),
  };
  return { problems, notes: notes.sort((a, b) => a.localeCompare(b)), counts };
}

function main(): number {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as Lockfile;
  const readLicence = (path: string): string | undefined => {
    const file = join(root, path, 'package.json');
    if (!existsSync(file)) return undefined;
    const json = JSON.parse(readFileSync(file, 'utf8')) as { license?: unknown; licenses?: unknown };
    return licenceOf(json.license) ?? licenceOf(json.licenses);
  };
  const res = checkLicences(lock, readLicence);
  if (res.notes.length > 0) process.stdout.write(`check:licences: allowed with a note (${res.notes.length}):\n${res.notes.map((n) => `  - ${n}`).join('\n')}\n`);
  if (res.problems.length > 0) {
    process.stderr.write(
      `check:licences failed: ${res.problems.length} package${res.problems.length === 1 ? '' : 's'} outside the policy:\n${res.problems.map((p) => `  - ${p}`).join('\n')}\n` +
        'Fix: use another package. A package the owner approves goes in the policy (docs/practices/dependencies-and-licences.md) and the constants of scripts/check-licences.ts, with a line in the PR saying why.\n',
    );
    return 1;
  }
  const { production, development, byLicence } = res.counts;
  process.stdout.write(`check:licences: ${production} production and ${development} development packages, all allowed (${Object.entries(byLicence).map(([k, v]) => `${k} ${v}`).join(', ')}).\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();

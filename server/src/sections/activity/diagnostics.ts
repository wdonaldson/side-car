// The diagnostics bundle (F13 US4, AC-F13-4.3, ADR-0017): recent logs, the Activity tail, versions, settings with
// credential references only, and the sections manifest, written to a folder and a .tar.gz. Nothing is uploaded.
// Order: redact every value, put `~` for the home folder, pseudonymize names (on by default), scan the result for
// token-shaped values, and only then write. A hit aborts before a byte reaches the disk.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { ActivityEntry } from '@prdash/contracts';
import { redactSecrets, redactString, TOKEN_PATTERNS } from '@prdash/core';

export interface SettingValue {
  key: string;
  value: unknown;
  scope?: string;
  /** The value is a credential reference (a path, a keychain item or a variable name), kept. Any other value under a secret-shaped key is removed. */
  secretRef?: boolean;
}

export interface Names {
  orgs?: readonly string[];
  repos?: readonly string[];
  users?: readonly string[];
}

export interface DiagnosticsInput {
  /** Where the bundle goes: `<outDir>/prdash-diagnostics-<stamp>` and the same with `.tar.gz`. */
  outDir: string;
  /** UTC ms; names the bundle and stamps it. */
  now: number;
  /** The period the logs and Activity cover, UTC ms. */
  period: { from: number; to: number };
  /** Recent log lines, oldest first, already limited to the period by the caller. */
  logs: readonly string[];
  /** The Activity tail for the period, as `activity.query.list` returns it. */
  activity: readonly ActivityEntry[];
  /** App, Node, API and migration versions, PM2 status and the like. */
  versions: Readonly<Record<string, unknown>>;
  settings: readonly SettingValue[];
  /** sections.json, parsed or as text. */
  manifest: unknown;
  /** The user's home folder, replaced by `~`. */
  homeDir?: string;
  /** Names to hide. Pseudonymized unless `pseudonymize` is false (the user's opt-in to share them). */
  names?: Names;
  pseudonymize?: boolean;
}

export interface DiagnosticsResult {
  dir: string;
  archive: string;
  /** Paths inside the bundle. */
  files: string[];
  pseudonyms: number;
}

export class DiagnosticsSecretError extends Error {
  constructor(readonly hits: readonly { file: string; pattern: string }[]) {
    super(`diagnostics bundle aborted: token-shaped value in ${hits.map((h) => `${h.file} (${h.pattern})`).join(', ')}. Nothing was written.`);
    this.name = 'DiagnosticsSecretError';
  }
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** Replaces each name with `org-1`, `repo-2`, `user-3`, longest first, so one name inside another does not break the other. */
export function createPseudonymizer(names: Names | undefined, homeDir: string | undefined): { apply(text: string): string; count: number } {
  const list: { name: string; label: string }[] = [];
  const add = (kind: string, values: readonly string[] | undefined): void => {
    [...new Set(values ?? [])].filter((n) => n.length >= 2).forEach((name, i) => list.push({ name, label: `${kind}-${i + 1}` }));
  };
  add('org', names?.orgs);
  add('repo', names?.repos);
  add('user', names?.users);
  list.sort((a, b) => b.name.length - a.name.length);
  const rules = list.map(({ name, label }) => ({ re: new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(name)}(?![A-Za-z0-9_-])`, 'g'), label }));
  const home = homeDir !== undefined && homeDir.length > 1 ? new RegExp(escapeRe(homeDir.replace(/\/+$/, '')), 'g') : undefined;
  return {
    count: list.length,
    apply(text) {
      let out = home === undefined ? text : text.replace(home, '~');
      for (const { re, label } of rules) out = out.replace(re, label);
      return out;
    },
  };
}

/** Throws DiagnosticsSecretError naming files and kinds, never values. */
export function assertNoSecrets(files: Readonly<Record<string, string>>): void {
  const hits: { file: string; pattern: string }[] = [];
  for (const [file, text] of Object.entries(files)) {
    for (const { name, pattern } of TOKEN_PATTERNS) {
      if (new RegExp(pattern.source, pattern.flags).test(text)) hits.push({ file, pattern: name });
    }
  }
  if (hits.length > 0) throw new DiagnosticsSecretError(hits);
}

/** A minimal ustar archive: regular files only, names up to 100 characters. */
export function tar(files: Readonly<Record<string, string>>, mtimeSeconds: number): Buffer {
  const blocks: Buffer[] = [];
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text, 'utf8');
    if (Buffer.byteLength(name) > 100) throw new Error(`tar name too long: ${name}`);
    const header = Buffer.alloc(512);
    const put = (value: string, at: number, length: number): void => void header.write(value, at, length, 'ascii');
    const octal = (n: number, length: number): string => `${n.toString(8).padStart(length - 1, '0')}\0`;
    put(name, 0, 100);
    put(octal(0o644, 8), 100, 8);
    put(octal(0, 8), 108, 8);
    put(octal(0, 8), 116, 8);
    put(octal(body.length, 12), 124, 12);
    put(octal(mtimeSeconds, 12), 136, 12);
    put('        ', 148, 8); // checksum counts these as spaces
    put('0', 156, 1);
    put('ustar\0', 257, 6);
    put('00', 263, 2);
    const sum = header.reduce((a, b) => a + b, 0);
    put(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

export function buildDiagnosticsBundle(input: DiagnosticsInput): DiagnosticsResult {
  const pseudo = createPseudonymizer(input.pseudonymize === false ? undefined : input.names, input.homeDir);
  const clean = (text: string): string => pseudo.apply(redactString(text));
  /** Redacts secrets, then rewrites string values only: a name that is also a property name never renames the property. */
  const mapStrings = (value: unknown): unknown => {
    if (typeof value === 'string') return clean(value);
    if (Array.isArray(value)) return value.map(mapStrings);
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v)]));
    return value;
  };
  const cleanData = (value: unknown): unknown => mapStrings(redactSecrets(value));
  /** A JSON log line keeps its keys; anything else is text. */
  const cleanLine = (line: string): string => {
    if (line.trimStart().startsWith('{')) {
      try {
        return JSON.stringify(cleanData(JSON.parse(line)));
      } catch {
        // not JSON: fall through to text
      }
    }
    return clean(line);
  };

  const settings = input.settings.map((s) => {
    const value = s.secretRef === true ? redactSecrets(s.value) : (redactSecrets({ [s.key]: s.value }) as Record<string, unknown>)[s.key];
    // A reference keeps its text unless it is itself token-shaped (core redaction already ran above).
    const kept = s.secretRef === true && typeof s.value === 'string' ? redactString(s.value) : value;
    return { key: s.key, ...(s.scope === undefined ? {} : { scope: s.scope }), secretRef: s.secretRef === true, value: kept };
  });

  const stamp = new Date(input.now).toISOString().replace(/[:.]/g, '-');
  const name = `prdash-diagnostics-${stamp}`;
  const manifest = typeof input.manifest === 'string' ? (JSON.parse(input.manifest) as unknown) : input.manifest;
  const text: Record<string, string> = {
    'bundle.json': json({
      createdAt: new Date(input.now).toISOString(),
      period: { from: new Date(input.period.from).toISOString(), to: new Date(input.period.to).toISOString() },
      pseudonymized: input.pseudonymize !== false,
      note: 'Made on this machine and never uploaded. Secrets are removed; home folder shown as ~.',
    }),
    'versions.json': json(cleanData(input.versions)),
    'settings.json': json(cleanData(settings)),
    'sections.json': json(manifest),
    'activity.json': json(cleanData(input.activity)),
    'logs/app.log': `${input.logs.map(cleanLine).join('\n')}${input.logs.length > 0 ? '\n' : ''}`,
  };
  // The sections manifest names no one; it is also scanned like the rest.
  assertNoSecrets(text);

  const dir = join(input.outDir, name);
  for (const [file, body] of Object.entries(text)) {
    const path = join(dir, file);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, body);
  }
  const archive = `${dir}.tar.gz`;
  writeFileSync(archive, gzipSync(tar(Object.fromEntries(Object.entries(text).map(([f, b]) => [`${name}/${f}`, b])), Math.floor(input.now / 1000))));
  return { dir, archive, files: Object.keys(text), pseudonyms: pseudo.count };
}

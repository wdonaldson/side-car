import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { declaredIn, migrationProblems, readExports, readMigrations, renderExports, renderMigrations } from '../generators/storage-registry.js';

// F00 T090 (ADR-0025): a migration is a file named for its version, and the storage public surface is one file per feature.

const storage = fileURLToPath(new URL('../../server/src/sections/storage/', import.meta.url));
const file = (name: string, version: number, section: string, sql: string[] = []) => ({ file: name, version, section, sql });

describe('the storage registry generator', () => {
  it('reads the version, the section and the SQL constants a migration file declares', () => {
    const source = ["export const SYNC_V6 = `x`;", "export const migration: Migration = { version: 6, section: 'sync', up: SYNC_V6 };", "export const helper = 1;"].join('\n');
    expect(declaredIn(source)).toEqual({ version: 6, section: 'sync', sql: ['SYNC_V6'] });
  });

  it('accepts files that are numbered 1, 2, 3 and named for what they declare', () => {
    expect(migrationProblems([file('0001-storage.ts', 1, 'storage'), file('0002-sync.ts', 2, 'sync')])).toEqual([]);
  });

  it('names a bad file name, a name that disagrees with the declaration, a repeated version and a gap', () => {
    const text = migrationProblems([
      file('notes.ts', 1, 'x'),
      file('0001-storage.ts', 1, 'storage'),
      file('0002-sync.ts', 3, 'sync'),
      file('0004-focus.ts', 4, 'focus'),
      file('0004-actions.ts', 4, 'actions'),
    ]).join('\n');
    expect(text).toMatch(/notes\.ts: not named/);
    expect(text).toMatch(/0002-sync\.ts: declares version 3 of sync, but its name says 2 of sync/);
    expect(text).toMatch(/0004-actions\.ts: has the same version as 0004-focus\.ts/);
    expect(text).toMatch(/version 3 is missing before 4/);
  });

  it('lists migrations in version order whatever order the files were found in', () => {
    const a = file('0002-sync.ts', 2, 'sync', ['SYNC_V2']);
    const b = file('0001-storage.ts', 1, 'storage', ['STORAGE_V1']);
    expect(renderMigrations([a, b])).toBe(renderMigrations([b, a]));
    expect(renderMigrations([a, b])).toContain('[m0001, m0002]');
    expect(renderExports(['z.ts', 'a.ts'])).toBe(renderExports(['a.ts', 'z.ts']));
  });

  it('keeps the storage migrations folder valid and its index what the folder says', () => {
    const files = readMigrations(`${storage}migrations/`);
    expect(files.length).toBeGreaterThanOrEqual(16);
    expect(migrationProblems(files)).toEqual([]);
    expect(readFileSync(`${storage}migrations/index.ts`, 'utf8')).toBe(renderMigrations(files));
  });

  it('keeps the storage index what exports/ says', () => {
    const files = readExports(`${storage}exports/`);
    expect(files.length).toBeGreaterThanOrEqual(30);
    expect(readFileSync(`${storage}index.ts`, 'utf8')).toBe(renderExports(files));
  });
});

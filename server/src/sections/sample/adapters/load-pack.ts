import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PACK_TABLES, PACK_VERSION, type PackTable, type SamplePack } from '../domain/pack.js';

/** From the checkout the file is five folders up; in the release the three bundles sit in `server/src/bin` and the pack beside `sections.json`, three up. */
const CANDIDATES = ['../../../../../packs/sample-pack.json', '../../../packs/sample-pack.json'].map((p) => fileURLToPath(new URL(p, import.meta.url)));
export const SAMPLE_PACK_FILE = CANDIDATES.find((f) => existsSync(f)) ?? (CANDIDATES[0] as string);

const isTable = (v: unknown): v is PackTable => {
  if (v === null || typeof v !== 'object') return false;
  const t = v as { columns?: unknown; rows?: unknown };
  return Array.isArray(t.columns) && t.columns.every((c) => typeof c === 'string' && /^[a-z_]+$/.test(c)) && Array.isArray(t.rows) && t.rows.every((r) => Array.isArray(r) && r.length === (t.columns as unknown[]).length);
};

/**
 * Reads the committed pack and refuses anything that is not one: a table outside the allow-list is an error, never skipped, so a pack that
 * was edited to carry credentials, jobs, settings or Activity cannot be loaded (ADR-0024).
 */
export function loadPack(file: string = SAMPLE_PACK_FILE): SamplePack {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const p = raw as Partial<SamplePack> | null;
  if (p === null || typeof p !== 'object' || p.version !== PACK_VERSION || typeof p.reference !== 'number' || p.tables === undefined || typeof p.tables !== 'object') {
    throw new Error('The sample pack is not a version 1 pack.');
  }
  const allowed = new Set<string>(PACK_TABLES);
  for (const [name, table] of Object.entries(p.tables)) {
    if (!allowed.has(name)) throw new Error(`The sample pack holds a table that is not on the allow-list: ${name}.`);
    if (!isTable(table)) throw new Error(`The sample pack's table ${name} is malformed.`);
  }
  return p as SamplePack;
}

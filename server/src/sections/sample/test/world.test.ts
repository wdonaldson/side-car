import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadPack } from '../adapters/load-pack.js';
import { buildWorld } from '../adapters/world.js';
import { PACK_TABLES, SAMPLE_PRINCIPAL, WEEK_MS } from '../domain/pack.js';

// F18 T043, T044 (AC-F18-8.10, 8.11): the committed pack loads only if it holds allow-listed tables, and the world built from it is a
// second, in-memory database in today's time with a made-up principal and nothing real.

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-pack-'));
  dirs.push(d);
  return d;
};

describe('the committed pack @AC-F18-8.11', () => {
  const pack = loadPack();

  it('holds only allow-listed tables, of made-up PRs from both platforms, with no secret, loopback address or real owner', () => {
    for (const name of Object.keys(pack.tables)) expect(PACK_TABLES as readonly string[]).toContain(name);
    expect(pack.tables['pull_request']?.rows.length).toBeGreaterThanOrEqual(8);
    expect(new Set((pack.tables['source']?.rows ?? []).map((r) => String(r[2])))).toEqual(new Set(['github', 'ado']));
    const text = JSON.stringify(pack);
    expect(text).not.toMatch(/127\.0\.0\.1|localhost|mock-token|mock-ado-pat|owner-1|ghp_|github_pat_/);
    expect(text).toContain(SAMPLE_PRINCIPAL);
    // Every time is an age: positive, and no older than a year.
    for (const row of pack.tables['pull_request']?.rows ?? []) {
      const created = row[(pack.tables['pull_request']?.columns ?? []).indexOf('created_at')];
      expect(typeof created === 'number' && created >= 0 && created < 365 * 86_400_000).toBe(true);
    }
  });

  it('refuses a pack that carries a table that is not on the allow-list, even one the schema has', () => {
    for (const bad of ['credential_ref', 'job', 'setting_override', 'activity_entry', 'change_event', 'not_a_table']) {
      const file = join(tmp(), 'p.json');
      writeFileSync(file, JSON.stringify({ version: 1, reference: 1, tables: { [bad]: { columns: ['id'], rows: [['x']] } } }));
      expect(() => loadPack(file), bad).toThrow(/allow-list/);
    }
    const file = join(tmp(), 'p.json');
    writeFileSync(file, JSON.stringify({ version: 2, reference: 1, tables: {} }));
    expect(() => loadPack(file)).toThrow(/version 1/);
  });
});

describe('the sample world @AC-F18-8.10', () => {
  it('is an in-memory database with the pack in it, a made-up principal, and times moved to today by whole weeks', () => {
    const pack = loadPack();
    const now = pack.reference + 3 * WEEK_MS + 2 * 86_400_000;
    const world = buildWorld(pack, () => now);
    try {
      expect(world.db.memory).toBe(true);
      expect((world.db.prepare("SELECT value FROM meta WHERE key = 'principal_id'").get() as { value: string }).value).toBe(SAMPLE_PRINCIPAL);
      expect(world.prs).toBeGreaterThan(0);
      // The newest `updated_at` is its age before the aligned instant, which is three whole weeks after the reference.
      const aligned = pack.reference + 3 * WEEK_MS;
      const newest = (world.db.prepare('SELECT max(updated_at) AS t FROM pull_request').get() as { t: number }).t;
      expect(newest).toBeLessThanOrEqual(aligned);
      expect(aligned - newest).toBeLessThan(WEEK_MS);
      // Its clock starts at the aligned instant and moves with the real one.
      expect(world.now()).toBe(aligned);
    } finally {
      world.close();
    }
  });

  it('never holds a credential, a job, a setting or an Activity row', () => {
    const world = buildWorld(loadPack(), () => Date.now());
    try {
      for (const t of ['credential_ref', 'credential_status', 'job', 'setting_override', 'activity_entry', 'change_event']) {
        expect((world.db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n, t).toBe(0);
      }
    } finally {
      world.close();
    }
  });
});

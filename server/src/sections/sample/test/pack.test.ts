import { describe, expect, it } from 'vitest';
import { MIGRATIONS, openMemoryStorage } from '../../storage/index.js';
import { EXCLUDED_TABLES, JSON_TIME_COLUMNS, PACK_TABLES, TIME_COLUMNS, WEEK_MS, alignedNow, mapJsonTimes, rebase, type SamplePack } from '../domain/pack.js';

// F18 T044 (AC-F18-8.11): the rules of a sample pack. Nothing real can be in it by accident, and its times move to today by whole weeks.

const db = openMemoryStorage(MIGRATIONS);
const tables = (db.prepare("select name from sqlite_master where type in ('table') and name not like 'sqlite_%' order by name").all() as { name: string }[]).map((t) => t.name);

describe('which tables a pack may hold @AC-F18-8.11', () => {
  it('has a decision for every table in the schema: in the pack or excluded with a reason, never both', () => {
    const decided = new Set<string>([...PACK_TABLES, ...Object.keys(EXCLUDED_TABLES)]);
    const undecided = tables.filter((t) => !decided.has(t));
    expect(undecided, `a new table needs a decision in server/src/sections/sample/domain/pack.ts: add it to PACK_TABLES (made-up PR data only) or EXCLUDED_TABLES with why`).toEqual([]);
    for (const t of PACK_TABLES) expect(EXCLUDED_TABLES[t], t).toBeUndefined();
    for (const t of [...PACK_TABLES, ...Object.keys(EXCLUDED_TABLES)]) expect(tables, `${t} is decided but is not in the schema`).toContain(t);
  });

  it('never holds credentials, jobs, settings, Activity or events', () => {
    for (const t of ['credential_ref', 'credential_status', 'job', 'setting_override', 'criterion_version', 'activity_entry', 'change_event', 'cost_ledger']) {
      expect((PACK_TABLES as readonly string[]).includes(t), t).toBe(false);
      expect(EXCLUDED_TABLES[t], t).toBeTruthy();
    }
  });

  it('lists every column that looks like a time, so a new one is moved too', () => {
    for (const t of PACK_TABLES) {
      const cols = (db.prepare(`pragma table_info(${t})`).all() as { name: string; type: string }[]);
      const timeLike = cols.filter((c) => c.type === 'INTEGER' && (/_at$|_until$/.test(c.name) || c.name === 'at' || c.name === 'stale_since'));
      for (const c of timeLike) expect(TIME_COLUMNS[t] ?? [], `${t}.${c.name} looks like a time and is not in TIME_COLUMNS`).toContain(c.name);
      for (const c of TIME_COLUMNS[t] ?? []) expect(cols.map((x) => x.name), `${t}.${c} is listed but not in the schema`).toContain(c);
      for (const c of JSON_TIME_COLUMNS[t] ?? []) expect(cols.map((x) => x.name), `${t}.${c}`).toContain(c);
    }
  });
});

describe('moving a pack to today', () => {
  const ref = Date.parse('2026-03-07T15:00:00Z'); // a Saturday

  it('moves by whole weeks, to the latest instant with the reference\'s weekday and time of day that is not after now', () => {
    expect(alignedNow(ref, ref)).toBe(ref);
    expect(alignedNow(ref, ref + 3 * 86_400_000)).toBe(ref);
    expect(alignedNow(ref, ref + 14 * 86_400_000 + 5)).toBe(ref + 2 * WEEK_MS);
    expect(alignedNow(ref, ref - 1000)).toBe(ref); // a clock before the build never moves a pack back
    for (const days of [1, 6, 8, 40, 400]) expect((alignedNow(ref, ref + days * 86_400_000) - ref) % WEEK_MS).toBe(0);
  });

  it('turns each age into a time, in columns and inside JSON, and leaves other cells alone', () => {
    const pack: SamplePack = {
      version: 1, reference: ref,
      tables: {
        pull_request: { columns: ['pr_key', 'title', 'created_at', 'closed_at'], rows: [['gh:a/b#1', 'A change', 3_600_000, null]] },
        closed_pr: { columns: ['pr_key', 'closed_at', 'snapshot'], rows: [['k', 60_000, JSON.stringify({ comments: [{ id: 'c', at: 1000, body: 'x' }], votes: [{ at: 2000, vote: 'approved' }], ai: { state: 'not-run' } })]] },
      },
    };
    const at = ref + 2 * WEEK_MS;
    const out = rebase(pack, at);
    expect(out['pull_request']?.rows).toEqual([['gh:a/b#1', 'A change', at - 3_600_000, null]]);
    const closed = out['closed_pr']?.rows[0] ?? [];
    expect(closed[1]).toBe(at - 60_000);
    expect(JSON.parse(String(closed[2]))).toEqual({ comments: [{ id: 'c', at: at - 1000, body: 'x' }], votes: [{ at: at - 2000, vote: 'approved' }], ai: { state: 'not-run' } });
  });

  it('leaves text that is not JSON as it is', () => {
    expect(mapJsonTimes('not json', (t) => t + 1)).toBe('not json');
  });
});

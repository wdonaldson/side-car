import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadBuiltinPack, readBuiltinPack } from '../app/builtin.js';
import { assemblePack, readPackFolder, sourceProblems } from '../app/builtin-source.js';

// F00 T088 (ADR-0025): the built-in pack is one file per criterion in packs/builtin/, assembled into the published format.

const header = { packVersion: '1.2.3', schemaVersion: '1.0.0', facts: '>=1.0 <2' };
const files = (entries: Record<string, unknown>): Map<string, unknown> => new Map(Object.entries(entries));

describe('the built-in pack folder', () => {
  it('assembles the header and the criteria in file-name order into the published format', () => {
    const pack = assemblePack(files({ '_pack.json': header, '0010-a.json': { id: 'a' }, '0020-b.json': { id: 'b' } }));
    expect(pack).toEqual({ ...header, criteria: [{ id: 'a' }, { id: 'b' }] });
  });

  it('reads files by their number, not by their text, so 0105 sits between 0100 and 0110 and 9 before 10', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pack-'));
    mkdirSync(dir, { recursive: true });
    for (const [name, body] of Object.entries({ '_pack.json': header, '10-b.json': { id: 'b' }, '9-a.json': { id: 'a' }, '0100-c.json': { id: 'c' } })) writeFileSync(join(dir, name), JSON.stringify(body));
    expect([...readPackFolder(dir).keys()]).toEqual(['_pack.json', '9-a.json', '10-b.json', '0100-c.json']);
  });

  it('names every problem: a bad name, an id that differs from the name, a repeated number, a repeated id, a missing header', () => {
    const problems = sourceProblems(files({ 'notes.json': {}, '0010-a.json': { id: 'x' }, '0020-b.json': { id: 'b' }, '020-c.json': { id: 'c' }, '0030-b.json': { id: 'b' } }));
    const text = problems.join('\n');
    expect(text).toMatch(/notes\.json: not named/);
    expect(text).toMatch(/0010-a\.json: the file name says "a" but the criterion's id is "x"/);
    expect(text).toMatch(/020-c\.json: has the same order number as 0020-b\.json/);
    expect(text).toMatch(/0030-b\.json: repeats the id of 0020-b\.json/);
    expect(text).toMatch(/_pack\.json is missing/);
    expect(() => assemblePack(files({ '0010-a.json': { id: 'a' } }))).toThrow(/_pack\.json is missing/);
  });

  it('is what the checkout ships: valid, in order, every file named for its criterion, and the same pack the app loads', () => {
    const raw = readBuiltinPack();
    expect(raw.criteria.length).toBeGreaterThanOrEqual(49);
    expect(new Set(raw.criteria.map((c) => c.id)).size).toBe(raw.criteria.length);
    expect(loadBuiltinPack().criteria.map((c) => c.id)).toEqual(raw.criteria.map((c) => c.id));
    expect(raw.criteria[0]?.id).toBe('view.waiting-on-me');
  });
});

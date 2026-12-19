import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { constantsIn, contributionsIn, readFolder, renderIndex } from '../generators/worker-compose.js';

// F00 T091 (ADR-0025): the worker's composition is the contribution files in server/src/worker-compose, listed by a generated index.

describe('the worker-compose index', () => {
  it('finds the contributions and the constants a file exports and ignores accessors and helpers', () => {
    const source = ['export const QUOTA_KIND = "x";', 'export const eventLogOf = (ctx) => 1;', 'export const quota: WorkerContribution = (ctx) => ({});', 'const hidden: WorkerContribution = () => ({});'].join('\n');
    expect(contributionsIn(source)).toEqual(['quota']);
    expect(constantsIn(source)).toEqual(['QUOTA_KIND']);
  });

  it('lists the files in a stable order, whatever order they were found in', () => {
    const a = { file: 'b.contribution.ts', names: ['b'], exports: ['B_KIND'] };
    const b = { file: 'a.contribution.ts', names: ['a1', 'a2'], exports: [] };
    expect(renderIndex([a, b])).toBe(renderIndex([b, a]));
    expect(renderIndex([a, b])).toContain('export const CONTRIBUTIONS: readonly WorkerContribution[] = [a1, a2, b];');
    expect(renderIndex([a, b])).toContain("export { B_KIND } from './b.contribution.js';");
  });

  it('is what the folder says now, and every contribution file has one', () => {
    const dir = fileURLToPath(new URL('../../server/src/worker-compose/', import.meta.url));
    const files = readFolder(dir);
    expect(files.length).toBeGreaterThanOrEqual(9);
    expect(readFileSync(`${dir}index.ts`, 'utf8')).toBe(renderIndex(files));
  });
});

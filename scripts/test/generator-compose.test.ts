import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contributionsIn, readFolder, renderIndex } from '../generators/compose.js';

// F00 T083 (ADR-0025): the service's composition is the contribution files in server/src/compose, listed by a generated index.

describe('the compose index', () => {
  it('finds the contributions a file exports and ignores accessors and helpers', () => {
    const source = ['export const credentialsOf = (ctx) => 1;', 'export const credentials: ServiceContribution = (ctx) => ({});', 'export const focus: ServiceContribution = (ctx) => ({});', 'const hidden: ServiceContribution = () => ({});'].join('\n');
    expect(contributionsIn(source)).toEqual(['credentials', 'focus']);
  });

  it('lists the files in a stable order, whatever order they were found in', () => {
    const a = { file: 'b.contribution.ts', names: ['b'] };
    const b = { file: 'a.contribution.ts', names: ['a1', 'a2'] };
    expect(renderIndex([a, b])).toBe(renderIndex([b, a]));
    expect(renderIndex([a, b])).toContain('export const CONTRIBUTIONS: readonly ServiceContribution[] = [a1, a2, b];');
  });

  it('is what the folder says now, and every contribution file has one', () => {
    const dir = fileURLToPath(new URL('../../server/src/compose/', import.meta.url));
    const files = readFolder(dir);
    expect(files.length).toBeGreaterThanOrEqual(10);
    expect(readFileSync(`${dir}index.ts`, 'utf8')).toBe(renderIndex(files));
  });
});

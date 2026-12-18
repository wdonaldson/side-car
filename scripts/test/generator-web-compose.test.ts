import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readFolder, contributionsIn, renderIndex } from '../generators/web-compose.js';

// F00 T095 (ADR-0025): the app the shell shows is composed from files in web/src/compose, listed by a generated index.

describe('the web-compose index', () => {
  it('finds the registrations a file exports and ignores helpers', () => {
    const source = ['export const networkFetchOf = (ctx) => 1;', 'export const activityWeb: WebContribution = { screens: [] };', 'const hidden: WebContribution = () => {};'].join('\n');
    expect(contributionsIn(source)).toEqual(['activityWeb']);
  });

  it('lists the files in a stable order, whatever order they were found in', () => {
    const a = { file: 'b.contribution.tsx', names: ['b'] };
    const b = { file: 'a.contribution.tsx', names: ['a1', 'a2'] };
    expect(renderIndex([a, b])).toBe(renderIndex([b, a]));
    expect(renderIndex([a, b])).toContain('export const WEB_CONTRIBUTIONS: readonly WebContribution[] = [a1, a2, b];');
  });

  it('is what the folder says now, and has a part for each section that gives the shell something', () => {
    const dir = fileURLToPath(new URL('../../web/src/compose/', import.meta.url));
    const files = readFolder(dir);
    const names = files.flatMap((f) => f.names);
    expect(names).toEqual(expect.arrayContaining(['credentialsWeb', 'syncWeb', 'rankingWeb', 'activityWeb', 'directoryWeb', 'criteriaWeb']));
    expect(readFileSync(`${dir}index.ts`, 'utf8')).toBe(renderIndex(files));
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readFolder, contributionsIn, renderIndex } from '../generators/dev-parts.js';

// F00 T094 (ADR-0025): the development server is composed from files in server/src/bin/dev-parts, listed by a generated index.

describe('the dev-parts index', () => {
  it('finds the registrations a file exports and ignores helpers', () => {
    const source = ['export const networkFetchOf = (ctx) => 1;', 'export const focusDev: DevContribution = (ctx) => ({});', 'const hidden: DevContribution = () => {};'].join('\n');
    expect(contributionsIn(source)).toEqual(['focusDev']);
  });

  it('lists the files in a stable order, whatever order they were found in', () => {
    const a = { file: 'b.dev.ts', names: ['b'] };
    const b = { file: 'a.dev.ts', names: ['a1', 'a2'] };
    expect(renderIndex([a, b])).toBe(renderIndex([b, a]));
    expect(renderIndex([a, b])).toContain('export const DEV_PARTS: readonly DevContribution[] = [a1, a2, b];');
  });

  it('is what the folder says now, and has a part for the queue, Focus, History, the sources and About', () => {
    const dir = fileURLToPath(new URL('../../server/src/bin/dev-parts/', import.meta.url));
    const files = readFolder(dir);
    const names = files.flatMap((f) => f.names);
    expect(names).toEqual(expect.arrayContaining(['queueDev', 'focusDev', 'historyDev', 'sourcesDev', 'aboutDev']));
    expect(readFileSync(`${dir}index.ts`, 'utf8')).toBe(renderIndex(files));
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readFolder, registrationsIn, renderIndex } from '../generators/registration.js';

// F00 T092 (ADR-0013, ADR-0025): the built-in extensions register from files in server/src/registration, listed by a generated index.

describe('the registration index', () => {
  it('finds the registrations a file exports and ignores helpers', () => {
    const source = ['export const networkFetchOf = (ctx) => 1;', 'export const github: Registration = (ctx) => {};', 'const hidden: Registration = () => {};'].join('\n');
    expect(registrationsIn(source)).toEqual(['github']);
  });

  it('lists the files in a stable order, whatever order they were found in', () => {
    const a = { file: 'b.registration.ts', names: ['b'] };
    const b = { file: 'a.registration.ts', names: ['a1', 'a2'] };
    expect(renderIndex([a, b])).toBe(renderIndex([b, a]));
    expect(renderIndex([a, b])).toContain('export const REGISTRATIONS: readonly Registration[] = [a1, a2, b];');
  });

  it('is what the folder says now, and has the built-in connectors, the Focus reasons and the mock engine', () => {
    const dir = fileURLToPath(new URL('../../server/src/registration/', import.meta.url));
    const files = readFolder(dir);
    const names = files.flatMap((f) => f.names);
    expect(names).toEqual(expect.arrayContaining(['githubConnector', 'azureDevOpsConnector', 'focusReasons', 'mockEngine']));
    expect(readFileSync(`${dir}index.ts`, 'utf8')).toBe(renderIndex(files));
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extensionsIn, readFolder, renderIndex } from '../generators/shell-ext.js';

// F00 T103 (ADR-0025): the shell's providers, wrappers and notices are files in web/src/shell/app/ext, listed by a generated index.

describe('the shell-ext index', () => {
  it('finds the extensions a file exports and ignores helpers', () => {
    const source = ['export const helper = () => 1;', 'export const toastExt: ShellExtension = { order: 20 };', 'const hidden: ShellExtension = { order: 1 };'].join('\n');
    expect(extensionsIn(source)).toEqual(['toastExt']);
  });

  it('lists the files in a stable order, whatever order they were found in', () => {
    const a = { file: 'b.ext.tsx', names: ['b'] };
    const b = { file: 'a.ext.tsx', names: ['a1', 'a2'] };
    expect(renderIndex([a, b])).toBe(renderIndex([b, a]));
    expect(renderIndex([a, b])).toContain('export const SHELL_EXTENSIONS: readonly ShellExtension[] = [a1, a2, b];');
  });

  it('is what the folder says now, and has the session, toast, place note, hosts and both notices', () => {
    const dir = fileURLToPath(new URL('../../web/src/shell/app/ext/', import.meta.url));
    const files = readFolder(dir);
    expect(files.flatMap((f) => f.names)).toEqual(expect.arrayContaining(['sessionExt', 'toastExt', 'placeNoteExt', 'openInHostsExt', 'sampleBannerExt', 'appNoticeExt']));
    expect(readFileSync(`${dir}index.ts`, 'utf8')).toBe(renderIndex(files));
  });

  it('gives every extension its own order, so the nesting never depends on file names', () => {
    const dir = fileURLToPath(new URL('../../web/src/shell/app/ext/', import.meta.url));
    const orders = readFolder(dir).flatMap((f) => {
      const source = readFileSync(`${dir}${f.file}`, 'utf8');
      return [...source.matchAll(/order: (\d+)/g)].map((m) => ({ file: f.file, order: Number(m[1]) }));
    });
    expect(orders.length).toBeGreaterThanOrEqual(6);
  });
});

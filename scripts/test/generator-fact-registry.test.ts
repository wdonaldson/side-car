import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readExports, readProviders, registrationsIn, renderExports, renderProviders } from '../generators/fact-registry.js';

// F00 T087 (ADR-0025): fact providers register from their own files, and the facts public surface is one file per feature.

const server = (path: string): string => fileURLToPath(new URL(`../../server/src/${path}`, import.meta.url));

describe('the fact registry generator', () => {
  it('finds the registrations a file exports and ignores other exports', () => {
    const source = ['export const riskProvider: FactProviderRegistration = (ctx) => x;', 'export const helper = 1;', 'const hidden: FactProviderRegistration = () => y;'].join('\n');
    expect(registrationsIn(source)).toEqual(['riskProvider']);
  });

  it('lists files in a stable order, whatever order they were found in', () => {
    const a = { file: 'b.provider.ts', names: ['bProvider'] };
    const b = { file: 'a.provider.ts', names: ['aProvider'] };
    expect(renderProviders([a, b])).toBe(renderProviders([b, a]));
    expect(renderProviders([a, b])).toContain('[aProvider, bProvider]');
    expect(renderExports(['z.ts', 'a.ts'])).toBe(renderExports(['a.ts', 'z.ts']));
  });

  it('keeps server/src/fact-providers/index.ts what the folder says, with every built-in provider', () => {
    const dir = server('fact-providers/');
    const files = readProviders(dir);
    expect(files.map((f) => f.file)).toEqual(['content.provider.ts', 'file.provider.ts', 'pr.provider.ts', 'provenance.provider.ts', 'readiness.provider.ts', 'risk.provider.ts']);
    expect(readFileSync(`${dir}index.ts`, 'utf8')).toBe(renderProviders(files));
  });

  it('keeps the facts index what exports/ says', () => {
    const dir = server('sections/facts/');
    const files = readExports(`${dir}exports/`);
    expect(files.length).toBeGreaterThanOrEqual(9);
    expect(readFileSync(`${dir}index.ts`, 'utf8')).toBe(renderExports(files));
  });
});

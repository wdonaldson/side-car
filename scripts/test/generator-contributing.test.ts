import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readParts, renderContributing } from '../generators/contributing.js';

// F00 T101 (ADR-0025): CONTRIBUTING.md is assembled from one file per topic in docs/contributing.

describe('the contributing page', () => {
  it('joins the parts in file-name order with a blank line between, whatever order they were found in', () => {
    const a = { file: '20-b.md', text: 'B\n' };
    const b = { file: '10-a.md', text: 'A1\nA2\n\n' };
    expect(renderContributing([a, b])).toBe(renderContributing([b, a]));
    expect(renderContributing([a, b]).split('\n').slice(1).join('\n')).toBe('A1\nA2\n\nB\n');
  });

  it('is what the parts say now, and opens with the title after the generated-file note', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const parts = readParts(`${root}docs/contributing/`);
    expect(parts.length).toBeGreaterThan(10);
    const page = readFileSync(`${root}CONTRIBUTING.md`, 'utf8');
    expect(page).toBe(renderContributing(parts));
    expect(page.split('\n')[1]).toBe('# Contributing to PR Review Dash');
  });
});

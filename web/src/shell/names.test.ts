/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NAMES, PLATFORM_LABEL, backTo, count, openInPlatform } from '@prdash/shared';
import { describe, expect, it } from 'vitest';

describe('names (AC-F18-2.3)', () => {
  it('leaving for the platform is "Open in", and nothing else uses that phrase', () => {
    expect(openInPlatform('github')).toBe('Open in GitHub');
    expect(openInPlatform('ado')).toBe('Open in Azure DevOps');
    for (const word of Object.values(NAMES)) expect(word).not.toMatch(/^Open/);
  });

  it('a count agrees with its noun', () => {
    expect(count(0, 'thread')).toBe('0 threads');
    expect(count(1, 'thread')).toBe('1 thread');
    expect(count(2, 'thread')).toBe('2 threads');
    expect(count(1, 'reply', 'replies')).toBe('1 reply');
    expect(count(3, 'reply', 'replies')).toBe('3 replies');
  });

  it('Back names its place', () => {
    expect(backTo(NAMES.fullQueue)).toBe('Back to Full queue');
  });

  // The glossary is what a person reads; this keeps it from drifting from the words the code uses.
  it('the glossary in docs/learn names every word here', () => {
    const glossary = readFileSync(fileURLToPath(new URL('../../../docs/learn/glossary.md', import.meta.url)), 'utf8');
    for (const word of [...Object.values(NAMES), ...Object.values(PLATFORM_LABEL), openInPlatform('github').replace('GitHub', '<platform>')]) {
      expect(glossary, `the glossary names "${word}"`).toContain(word);
    }
  });
});

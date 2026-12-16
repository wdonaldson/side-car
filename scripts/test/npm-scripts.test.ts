import { describe, expect, it } from 'vitest';
import { expandScript } from '../lib/npm-scripts.js';

describe('expandScript', () => {
  const scripts = { ci: 'npm run ci:core && npm run test:stories', 'ci:core': 'npm run lint && npm run check:x', lint: 'eslint .', loop: 'npm run loop' };

  it('includes the text of every script it calls, however deep', () => {
    const text = expandScript(scripts, 'ci');
    expect(text).toContain('npm run check:x');
    expect(text).toContain('eslint .');
    expect(text).toContain('npm run test:stories');
  });

  it('is empty for an unknown script and stops at a cycle', () => {
    expect(expandScript(scripts, 'nope')).toBe('');
    expect(expandScript(scripts, 'loop')).toBe('npm run loop ');
  });
});

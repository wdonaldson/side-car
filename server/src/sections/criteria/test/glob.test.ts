import { describe, expect, it } from 'vitest';
import { compileGlob } from '../domain/glob.js';

// F17 T002: the glob matcher behind the `glob` operator.

describe('compileGlob', () => {
  it.each([
    ['**/*.md', 'README.md', true], ['**/*.md', 'a/b/c.md', true], ['**/*.md', 'a/b/c.mdx', false],
    ['docs/**', 'docs/a/b.md', true], ['docs/**', 'docs', true], ['docs/**', 'documents/a', false],
    ['src/*.ts', 'src/a.ts', true], ['src/*.ts', 'src/a/b.ts', false], ['*', 'a/b', false], ['**', 'a/b', true],
    ['a?c', 'abc', true], ['a?c', 'a/c', false], ['.github/**', '.github/workflows/ci.yml', true], ['*.lock', '.x.lock', true],
    ['{docs,test}/**', 'test/a.ts', true], ['{docs,test}/**', 'src/a.ts', false], ['*.{md,txt}', 'a.txt', true],
    ['Dockerfile', 'Dockerfile', true], ['Dockerfile', 'dockerfile', false], ['a/**/b', 'a/b', true], ['a/**/b', 'a/x/y/b', true], ['a/**/b', 'a/xb', false],
  ])('%s on %s is %s', (pattern, text, expected) => {
    expect(compileGlob(pattern)(text)).toBe(expected);
  });

  it('takes a list: any pattern matches', () => {
    expect(compileGlob(['docs/**', '*.md'])('x.md')).toBe(true);
    expect(compileGlob(['docs/**', '*.md'])('src/x.ts')).toBe(false);
  });

  it('refuses a pattern it will not take', () => {
    expect(() => compileGlob('')).toThrow(/1 to 256/);
    expect(() => compileGlob('a{b')).toThrow(/closing/);
    expect(() => compileGlob('{a,{b,c}}')).toThrow(/nested/);
    expect(() => compileGlob(`{${Array.from({ length: 17 }, (_, i) => i).join(',')}}`)).toThrow(/at most 16/);
    expect(() => compileGlob('{a,b}{c,d}{e,f}{g,h}{i,j}')).toThrow(/at most 16/);
  });
});

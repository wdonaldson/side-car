import { describe, expect, it } from 'vitest';
import { compileGlob, matchByProgram } from '../domain/glob.js';
import { rng } from './helpers.js';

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

describe('the fast shapes', () => {
  // The shapes the benchmark relies on (a literal, a prefix, `**/name`, `**/dir/**`, `*.ext`, `**/*.ext`) must decide exactly as
  // the dynamic program does, over patterns and paths drawn from the same few pieces so every shape meets its edge cases.
  const PIECES = ['', 'a', 'ab', 'src', 'docs/', 'auth/', '.md', '.ts', 'x/y', '*', '**', '**/', '/**', '/', '?'];
  const TEXTS = ['', 'a', 'ab', 'a/b', 'src/a.ts', 'auth/x', 'x/auth/y', 'x/auth', 'xauth/y', 'docs/a.md', 'docs', 'a.md', '.md', '/.md', 'x/y.md', 'x/y/z.md', 'x/y', 'abab', 'src/', '/src'];

  it('agree with the program over 3,000 random patterns', () => {
    const r = rng(7);
    let checked = 0;
    for (let i = 0; i < 3000; i++) {
      const pattern = Array.from({ length: 1 + Math.floor(r() * 4) }, () => PIECES[Math.floor(r() * PIECES.length)] as string).join('');
      if (pattern === '') continue;
      const fast = compileGlob(pattern);
      for (const text of TEXTS) {
        // `dir/**` also matches `dir`, which the compiler adds; the program on the bare pattern does not, so compare with it added.
        const program = matchByProgram(pattern, text) || (pattern.endsWith('/**') && matchByProgram(pattern.slice(0, -3), text));
        expect(fast(text), `${pattern} on ${text}`).toBe(program);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(40_000);
  });
});

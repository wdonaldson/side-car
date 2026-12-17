import { describe, expect, it } from 'vitest';
import { matchCodeowners, parseCodeowners } from '../domain/codeowners.js';

// F01 T012: CODEOWNERS parsing and last-match-wins, from a corpus of the lines GitHub's own documentation shows.

const owners = (file: string, path: string): readonly string[] | undefined => matchCodeowners(parseCodeowners(file).rules, path)?.owners;

describe('parsing', () => {
  it('reads patterns and owners in order, dropping the @ and keeping teams as org/slug and emails as written', () => {
    const { rules, problems } = parseCodeowners(`# Owners\n\n* @contoso/web\n/package.json @contoso/platform @ada\n*.md docs@example.test\n`);
    expect(problems).toEqual([]);
    expect(rules).toEqual([
      { pattern: '*', owners: ['contoso/web'], source: 'codeowners', order: 0, required: false },
      { pattern: '/package.json', owners: ['contoso/platform', 'ada'], source: 'codeowners', order: 1, required: false },
      { pattern: '*.md', owners: ['docs@example.test'], source: 'codeowners', order: 2, required: false },
    ]);
  });

  it('marks every rule required when the platform requires an owner review', () => {
    expect(parseCodeowners('* @a\n/x @b\n', { required: true }).rules.map((r) => r.required)).toEqual([true, true]);
  });

  it('ignores comments, blank lines, inline comments, a BOM and Windows line ends', () => {
    const { rules } = parseCodeowners('\uFEFF# top\r\n\r\n* @a # trailing note\r\n   # indented comment\r\n/docs/ @b\r\n');
    expect(rules.map((r) => [r.pattern, r.owners])).toEqual([['*', ['a']], ['/docs/', ['b']]]);
  });

  it('keeps a rule with no owners (it un-owns what it matches) and numbers rules without counting skipped lines', () => {
    const { rules, problems } = parseCodeowners('* @a\n/vendor/\n!/nope @b\n[ab].js @b\n/x @not an owner\n/y @c\n');
    expect(rules.map((r) => [r.order, r.pattern, r.owners])).toEqual([[0, '*', ['a']], [1, '/vendor/', []], [2, '/y', ['c']]]);
    expect(problems.map((p) => p.line)).toEqual([3, 4, 5]);
    expect(problems.every((p) => p.message.length > 0)).toBe(true);
  });

  it('supports an escaped space and an escaped # in a pattern', () => {
    expect(parseCodeowners('/my\\ docs/ @a\n\\#notes @b\n').rules.map((r) => r.pattern)).toEqual(['/my docs/', '#notes']);
  });

  it('accepts bot and dotted team names, and refuses a malformed owner', () => {
    expect(parseCodeowners('* @dependabot[bot] @contoso/web.team_1\n').rules[0]?.owners).toEqual(['dependabot[bot]', 'contoso/web.team_1']);
    expect(parseCodeowners('* @\n* contoso/web\n* @a/b/c\n').rules).toEqual([]);
  });
});

describe('last match wins', () => {
  const file = '* @default\n*.js @js\n/src/ @src\n/src/billing/ @billing\n';
  it('gives the later, more specific line', () => {
    expect(owners(file, 'README.md')).toEqual(['default']);
    expect(owners(file, 'lib/a.js')).toEqual(['js']);
    expect(owners(file, 'src/a.ts')).toEqual(['src']);
    expect(owners(file, 'src/billing/invoice.ts')).toEqual(['billing']);
    expect(owners(file, 'src/billing/ui/a.js')).toEqual(['billing']);
  });

  it('lets an earlier specific line lose to a later general one', () => {
    expect(owners('/docs/ @docs\n* @everyone\n', 'docs/a.md')).toEqual(['everyone']);
  });

  it('lets a rule with no owners clear ownership, and says nothing when no rule matches', () => {
    expect(owners('* @a\n/vendor/\n', 'vendor/x/y.js')).toEqual([]);
    expect(owners('/src/ @a\n', 'README.md')).toBeUndefined();
  });

  it('returns the rule itself, so a consumer can read its order and whether review is required', () => {
    const rules = parseCodeowners('* @a\n/x/ @b\n', { required: true }).rules;
    expect(matchCodeowners(rules, '/x/y')).toMatchObject({ order: 1, required: true, owners: ['b'] });
  });
});

describe('pattern semantics', () => {
  const m = (pattern: string, path: string): boolean => owners(`${pattern} @o\n`, path) !== undefined;

  it('matches a bare name at any depth, as a file or a directory and what is under it', () => {
    expect(m('docs', 'docs/a.md')).toBe(true);
    expect(m('docs', 'src/docs/a/b.md')).toBe(true);
    expect(m('docs', 'mydocs/a.md')).toBe(false);
    expect(m('package.json', 'web/package.json')).toBe(true);
  });

  it('anchors a leading slash, and a slash in the middle, at the root', () => {
    expect(m('/docs', 'docs/a.md')).toBe(true);
    expect(m('/docs', 'src/docs/a.md')).toBe(false);
    expect(m('src/api', 'src/api/x.ts')).toBe(true);
    expect(m('src/api', 'lib/src/api/x.ts')).toBe(false);
  });

  it('treats a trailing slash as a directory: everything under it, at any depth unless anchored', () => {
    expect(m('apps/', 'apps/a.ts')).toBe(true);
    expect(m('apps/', 'x/apps/y/a.ts')).toBe(true);
    expect(m('apps/', 'apps')).toBe(false);
    expect(m('/build/logs/', 'build/logs/a/b.log')).toBe(true);
    expect(m('/build/logs/', 'src/build/logs/a.log')).toBe(false);
  });

  it('stops * at a slash: docs/* is the files directly in docs, not below it', () => {
    expect(m('docs/*', 'docs/a.md')).toBe(true);
    expect(m('docs/*', 'docs/build/a.md')).toBe(false);
    expect(m('/docs/*', 'docs/a.md')).toBe(true);
    expect(m('*.js', 'a/b/c.js')).toBe(true);
    expect(m('*.js', 'a/b/c.jsx')).toBe(false);
    expect(m('/*.js', 'a.js')).toBe(true);
    expect(m('/*.js', 'lib/a.js')).toBe(false);
  });

  it('lets ** cross slashes: leading, trailing and in the middle', () => {
    expect(m('**/logs', 'logs/a')).toBe(true);
    expect(m('**/logs', 'a/b/logs/c.log')).toBe(true);
    expect(m('/docs/**', 'docs/a/b/c.md')).toBe(true);
    expect(m('/docs/**', 'docs')).toBe(false);
    expect(m('/a/**/z', 'a/z')).toBe(true);
    expect(m('/a/**/z', 'a/b/c/z')).toBe(true);
    expect(m('/a/**/z', 'b/a/z')).toBe(false);
  });

  it('matches ? as one character that is not a slash, and is case sensitive', () => {
    expect(m('/file?.txt', 'file1.txt')).toBe(true);
    expect(m('/file?.txt', 'file12.txt')).toBe(false);
    expect(m('/README.md', 'readme.md')).toBe(false);
  });

  it('does not let regular expression characters in a pattern mean anything', () => {
    expect(m('/a+b(1).txt', 'a+b(1).txt')).toBe(true);
    expect(m('/a.b', 'axb')).toBe(false);
    expect(m('/a$', 'a$')).toBe(true);
  });
});

describe('the scenario CODEOWNERS', () => {
  const file = '# Owners\n* @contoso/web\n/package.json @contoso/platform\n/package-lock.json @contoso/platform\n/scripts/ @contoso/platform\n/src/billing/ @contoso/billing\n';
  it('assigns each path to the team the file names', () => {
    expect(owners(file, 'src/queue/filters.ts')).toEqual(['contoso/web']);
    expect(owners(file, 'package.json')).toEqual(['contoso/platform']);
    expect(owners(file, 'scripts/release/run.sh')).toEqual(['contoso/platform']);
    expect(owners(file, 'src/billing/rate.ts')).toEqual(['contoso/billing']);
  });
});

import type { OwnershipRule } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { matchOwnership, type OwnershipMe } from '../domain/ownership.js';

// F03 T021, AC-F03-2.1 and 2.2: who owns the changed files, over tables of overlapping rules. Fictional names.

const me: OwnershipMe = { logins: ['riley'], emails: ['riley@contoso.example'], teams: ['contoso/payments'], teamsReadable: true };
const co = (order: number, pattern: string, ...owners: string[]): OwnershipRule => ({ pattern, owners, source: 'codeowners', order, required: false });
const policy = (order: number, pattern: string, required: boolean, ...owners: string[]): OwnershipRule => ({ pattern, owners, source: 'path-policy', order, required });
const owns = (rules: OwnershipRule[], paths: string[], who: OwnershipMe = me): string[] => matchOwnership(rules, paths, who).owned.map((o) => o.path);

describe('CODEOWNERS: which rule decides (AC-F03-2.1)', () => {
  it('lets the last matching rule decide, so a later rule can take a file away from the user', () => {
    const rules = [co(1, '*', '@contoso/platform'), co(2, '/ledger/', '@contoso/payments'), co(3, '/ledger/legacy/', '@someone-else')];
    expect(owns(rules, ['README.md', 'ledger/write.ts', 'ledger/legacy/old.ts'])).toEqual(['ledger/write.ts']);
  });

  it('is decided by order, not by the order the rules are listed in', () => {
    const rules = [co(3, '/ledger/legacy/', '@someone-else'), co(1, '*', '@riley'), co(2, '/ledger/', '@riley')];
    expect(owns(rules, ['ledger/legacy/old.ts'])).toEqual([]);
  });

  it('treats a deciding rule with no owners as owned by nobody', () => {
    const rules = [co(1, '*', '@riley'), co(2, '/vendor/')];
    expect(owns(rules, ['src/a.ts', 'vendor/lib.js'])).toEqual(['src/a.ts']);
  });

  it('says which rule and pattern decided, and the owner that made the file the user’s', () => {
    const r = matchOwnership([co(4, '/ledger/', '@contoso/payments')], ['ledger/write.ts'], me).owned[0];
    expect(r).toEqual({ path: 'ledger/write.ts', rule: 'CODEOWNERS rule 4', pattern: '/ledger/', via: 'codeowners', owner: '@contoso/payments' });
  });

  it('counts a file the user owns through a login, an email or a team, in any case', () => {
    expect(owns([co(1, '*.md', '@Riley')], ['a.md'])).toEqual(['a.md']);
    expect(owns([co(1, '*.md', 'Riley@Contoso.example')], ['a.md'])).toEqual(['a.md']);
    expect(owns([co(1, '*.md', '@Contoso/Payments')], ['a.md'])).toEqual(['a.md']);
    expect(owns([co(1, '*.md', '@contoso/other-team')], ['a.md'])).toEqual([]);
  });
});

describe('CODEOWNERS patterns (gitignore style)', () => {
  const only = (pattern: string, paths: string[]): string[] => owns([co(1, pattern, '@riley')], paths);

  it('matches a bare name or glob at any depth, and `*` stays inside one directory', () => {
    expect(only('*.js', ['a.js', 'src/b.js', 'src/deep/c.js', 'a.jsx', 'src/js'])).toEqual(['a.js', 'src/b.js', 'src/deep/c.js']);
    expect(only('docs', ['docs/a.md', 'x/docs/b.md', 'docs.md'])).toEqual(['docs/a.md', 'x/docs/b.md']);
  });

  it('anchors a pattern that starts with a slash or has one in the middle', () => {
    expect(only('/docs/', ['docs/a.md', 'x/docs/b.md'])).toEqual(['docs/a.md']);
    expect(only('docs/*', ['docs/a.md', 'x/docs/b.md', 'docs/sub/c.md'])).toEqual(['docs/a.md']);
    expect(only('/docs/*', ['docs/a.md', 'docs/sub/c.md'])).toEqual(['docs/a.md']);
    expect(only('/src/app', ['src/app/main.ts', 'other/src/app/main.ts'])).toEqual(['src/app/main.ts']);
  });

  it('lets a trailing slash name a directory only, and a directory owns what is inside it', () => {
    expect(only('build/', ['build/out.js', 'src/build/out.js', 'build'])).toEqual(['build/out.js', 'src/build/out.js']);
  });

  it('lets `docs/*` cover only the files directly in docs, while `docs/`, `docs` and `docs/**` cover everything under it', () => {
    const paths = ['docs/a.md', 'docs/sub/b.md', 'docs/sub/deep/c.md'];
    expect(only('docs/*', paths)).toEqual(['docs/a.md']);
    expect(only('/docs/', paths)).toEqual(paths);
    expect(only('/docs', paths)).toEqual(paths);
    expect(only('/docs/**', paths)).toEqual(paths);
    expect(only('/docs/*/', paths)).toEqual(['docs/sub/b.md', 'docs/sub/deep/c.md']);
  });

  it('handles `**` in the middle, at the start and at the end', () => {
    expect(only('/src/**/test/', ['src/test/a.ts', 'src/a/b/test/c.ts', 'src/a/b/c.ts'])).toEqual(['src/test/a.ts', 'src/a/b/test/c.ts']);
    expect(only('**/migrations/*.sql', ['db/migrations/1.sql', 'migrations/2.sql', 'db/migrations/x/3.sql'])).toEqual(['db/migrations/1.sql', 'migrations/2.sql']);
    expect(only('/ledger/**', ['ledger/a.ts', 'ledger/x/b.ts', 'other/ledger/c.ts'])).toEqual(['ledger/a.ts', 'ledger/x/b.ts']);
  });

  it('matches `?` as one character that is not a slash, and `*` as a whole name', () => {
    expect(only('file?.ts', ['file1.ts', 'file12.ts', 'file.ts'])).toEqual(['file1.ts']);
    expect(only('*', ['a', 'b/c'])).toEqual(['a', 'b/c']);
  });

  it('is case-sensitive, as paths are', () => {
    expect(only('README.md', ['readme.md'])).toEqual([]);
  });

  it('ignores a blank pattern, and one longer than the limit', () => {
    expect(only('   ', ['a'])).toEqual([]);
    expect(only(`${'a'.repeat(2000)}`, ['a'])).toEqual([]);
  });
});

describe('Azure DevOps required-reviewer policies (AC-F03-2.2)', () => {
  it('owns the paths a required policy’s filter matches when the user is a reviewer, directly or through a group', () => {
    const groups: OwnershipMe = { ...me, teams: ['[Payments]\\Reviewers'] };
    const rules = [policy(1, '/ledger/*', true, '[Payments]\\Reviewers'), policy(2, '/docs/*', true, 'someone@contoso.example')];
    expect(owns(rules, ['ledger/write.cs', 'ledger/sub/x.cs', 'docs/a.md', 'other.cs'], groups)).toEqual(['ledger/write.cs', 'ledger/sub/x.cs']);
    expect(owns(rules, ['ledger/write.cs'], me)).toEqual([]);
  });

  it('ignores a policy that is not required, and one the user is not a reviewer of', () => {
    expect(owns([policy(1, '/ledger/*', false, 'riley@contoso.example')], ['ledger/a.cs'])).toEqual([]);
  });

  it('reads `;` as several filters and `!` as an exclusion, case-insensitively', () => {
    const rules = [policy(1, '/src/*;/Docs/*;!/src/generated/*', true, 'riley@contoso.example')];
    expect(owns(rules, ['src/a.cs', 'src/generated/b.cs', 'docs/c.md', 'other/d.cs'])).toEqual(['src/a.cs', 'docs/c.md']);
  });

  it('matches `*.cs` anywhere and a bare folder', () => {
    expect(owns([policy(1, '*.cs', true, 'riley@contoso.example')], ['a/b/c.cs', 'a.txt'])).toEqual(['a/b/c.cs']);
    expect(owns([policy(1, '/ledger', true, 'riley@contoso.example')], ['ledger/a.cs', 'ledgers/b.cs'])).toEqual(['ledger/a.cs']);
  });

  it('reports the policy that decided', () => {
    expect(matchOwnership([policy(2, '/ledger/*', true, 'riley@contoso.example')], ['ledger/a.cs'], me).owned[0]).toMatchObject({ rule: 'policy 2', via: 'path-policy', pattern: '/ledger/*', owner: 'riley@contoso.example' });
  });
});

describe('a team the credential cannot read', () => {
  const blind: OwnershipMe = { logins: ['riley'], emails: [], teams: [], teamsReadable: false };

  it('leaves the file undecided, not "not owner", when the deciding rule names a team', () => {
    const r = matchOwnership([co(1, '/ledger/', '@contoso/payments')], ['ledger/a.ts', 'other.ts'], blind);
    expect(r).toEqual({ owned: [], undecided: ['ledger/a.ts'] });
  });

  it('still owns a file named by the user’s own login, and decides a rule that names no team', () => {
    const r = matchOwnership([co(1, '/a/', '@contoso/payments', '@riley'), co(2, '/b/', '@someone-else')], ['a/x.ts', 'b/y.ts'], blind);
    expect(r.owned.map((o) => o.path)).toEqual(['a/x.ts']);
    expect(r.undecided).toEqual([]);
  });

  it('leaves a path policy undecided when it names a group', () => {
    expect(matchOwnership([policy(1, '/ledger/*', true, '[Payments]\\Reviewers')], ['ledger/a.cs'], blind).undecided).toEqual(['ledger/a.cs']);
  });

  it('decides normally when membership can be read, even for a team the user is not in', () => {
    expect(matchOwnership([co(1, '/ledger/', '@contoso/other')], ['ledger/a.ts'], { ...blind, teamsReadable: true })).toEqual({ owned: [], undecided: [] });
  });
});

/**
 * The time of `fn` as the best of up to five runs, stopping at the first inside `limit` (#683). A busy machine slows some runs, not
 * every run, so the best is what the code costs; a match that backtracks is slow in every run and still fails.
 */
const bestMs = (fn: () => void, limit: number): number => {
  let best = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 5 && best >= limit; run += 1) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
};

describe('hostile input', () => {
  it('finishes quickly on a pattern made to backtrack, over a long path', () => {
    const pattern = `${'*a'.repeat(200)}b`;
    const path = `${'a'.repeat(3000)}/${'a'.repeat(900)}`;
    const run = (): void => void matchOwnership([co(1, pattern, '@riley'), co(2, `/${'**/'.repeat(100)}x`, '@riley'), policy(3, `${'*a'.repeat(200)}b`, true, 'riley@contoso.example')], [path], me);
    expect(bestMs(run, 1500)).toBeLessThan(1500);
  });

  it('skips a path longer than the limit and an empty one, and treats the pattern as text, never as an expression', () => {
    expect(owns([co(1, '*', '@riley')], ['', 'a'.repeat(5000)])).toEqual([]);
    expect(owns([co(1, '(a+)+$', '@riley'), co(2, '[a-z]+', '@riley')], ['aaaa', 'abc'])).toEqual([]);
  });

  it('handles a thousand files against a hundred rules', () => {
    const rules = Array.from({ length: 100 }, (_, i) => co(i, `/dir${i}/`, i % 2 === 0 ? '@riley' : '@other'));
    const paths = Array.from({ length: 1000 }, (_, i) => `dir${i % 100}/file${i}.ts`);
    expect(matchOwnership(rules, paths, me).owned).toHaveLength(500);
    expect(bestMs(() => void matchOwnership(rules, paths, me), 1000)).toBeLessThan(1000);
  });
});

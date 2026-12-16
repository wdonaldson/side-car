import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fastImportStream, openGitStore, type GitStore, type RepoSpec } from '../src/index.js';

const spec: RepoSpec = {
  id: 'contoso/web-app',
  defaultBranch: 'main',
  files: { 'README.md': '# web-app\n', '.github/CODEOWNERS': '* @contoso/web\n' },
  branches: [
    { name: 'feature/a', changes: [{ path: 'src/a.ts', status: 'added', additions: 5 }, { path: 'src/old.ts', status: 'modified', additions: 4, deletions: 2 }] },
    { name: 'feature/b', from: 'feature/a', changes: [{ path: 'src/a.ts', status: 'modified', additions: 2, deletions: 1 }, { path: 'docs/gone.md', status: 'removed' }] },
    { name: 'feature/c', changes: [{ path: 'src/old.ts', status: 'modified', additions: 3, deletions: 2 }] },
    { name: 'feature/r', changes: [{ path: 'src/new-name.ts', status: 'renamed', previousPath: 'src/renamed-from.ts' }] },
  ],
  extraRefs: [{ ref: 'refs/pull/101/head', branch: 'feature/a' }],
};

const stores: GitStore[] = [];
const open = (s: RepoSpec = spec): GitStore => {
  const store = openGitStore([s]);
  stores.push(store);
  return store;
};
afterEach(() => {
  for (const s of stores.splice(0)) s.dispose();
});
const git = (dir: string, ...args: string[]): string => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

describe('the synthetic git fixture', () => {
  it('builds one branch per spec branch, and the extra refs', () => {
    const store = open();
    expect([...store.branches(spec.id).keys()].sort()).toEqual(['feature/a', 'feature/b', 'feature/c', 'feature/r', 'main']);
    const dir = store.repoDir(spec.id);
    expect(git(dir, 'rev-parse', 'refs/pull/101/head')).toBe(store.branches(spec.id).get('feature/a'));
  });

  it('gives the same shas on every build, from the same spec', () => {
    const a = open().branches(spec.id);
    const b = open().branches(spec.id);
    expect([...a]).toEqual([...b]);
    expect(fastImportStream(spec)).toBe(fastImportStream(spec));
  });

  it('puts the changes in the branch: added, modified, removed and renamed files', () => {
    const dir = open().repoDir(spec.id);
    const files = (ref: string): string[] => git(dir, 'ls-tree', '-r', '--name-only', ref).split('\n');
    expect(files('main')).toEqual(expect.arrayContaining(['README.md', 'src/old.ts', 'docs/gone.md', 'src/renamed-from.ts']));
    expect(files('feature/a')).toContain('src/a.ts');
    expect(files('feature/b')).toContain('src/a.ts');
    expect(files('feature/b')).not.toContain('docs/gone.md');
    expect(files('feature/r')).toContain('src/new-name.ts');
    expect(files('feature/r')).not.toContain('src/renamed-from.ts');
    expect(git(dir, 'diff', '--numstat', 'main', 'feature/a')).toMatch(/src\/old\.ts/);
    expect(git(dir, 'show', 'feature/a:src/a.ts').split('\n')).toHaveLength(5);
  });

  it('stacks a branch on the one it starts from', () => {
    const store = open();
    const dir = store.repoDir(spec.id);
    expect(git(dir, 'merge-base', 'feature/a', 'feature/b')).toBe(store.branches(spec.id).get('feature/a'));
  });

  it('keeps the code synthetic: lines name the file and the branch, nothing else', () => {
    const dir = open().repoDir(spec.id);
    const text = git(dir, 'show', 'feature/c:src/old.ts');
    expect(text).toContain('src/old.ts: feature/c change 1');
    expect(git(dir, 'log', '--format=%an <%ae>', 'feature/c')).toBe('Mock Author <mock@example.invalid>\nMock Author <mock@example.invalid>');
  });

  it('refuses an unsafe branch name', () => {
    expect(() => fastImportStream({ ...spec, branches: [{ name: 'a b; rm', changes: [] }] })).toThrow(/Unsafe branch/);
    expect(() => fastImportStream({ ...spec, branches: [{ name: '../x', changes: [] }] })).toThrow(/Unsafe branch/);
  });

  it('survives a branch that starts from itself or from an unknown branch', () => {
    const s: RepoSpec = { ...spec, extraRefs: [], branches: [{ name: 'x', from: 'x', changes: [] }, { name: 'y', from: 'nope', changes: [] }] };
    expect([...open(s).branches(spec.id).keys()].sort()).toEqual(['main', 'x', 'y']);
  });

  it('is cloneable from a local path, with the branches and the pull ref', () => {
    const store = open();
    const work = mkdtempSync(join(tmpdir(), 'prdash-clone-'));
    try {
      git(work, 'init', '-q');
      git(work, 'fetch', '-q', store.repoDir(spec.id), '+refs/heads/*:refs/remotes/origin/*', 'refs/pull/101/head:refs/pull/101/head');
      expect(git(work, 'rev-parse', 'refs/remotes/origin/feature/b')).toBe(store.branches(spec.id).get('feature/b'));
      expect(readFileSync(join(store.repoDir(spec.id), 'HEAD'), 'utf8').trim()).toBe('ref: refs/heads/main');
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

describe('merging in the fixture', () => {
  const at = new Date('2026-03-02T10:00:00Z');

  it('merges a branch into its base: two parents, the base branch moves, the same sha every run', () => {
    const run = (): { sha: string; parents: string } => {
      const store = open();
      const res = store.merge(spec.id, { base: 'main', head: 'feature/a', message: 'Merge a', at });
      if (!res.ok) throw new Error('expected a clean merge');
      expect(store.branches(spec.id).get('main')).toBe(res.sha);
      return { sha: res.sha, parents: git(store.repoDir(spec.id), 'rev-list', '--parents', '-n', '1', res.sha) };
    };
    const first = run();
    expect(first.parents.split(' ')).toHaveLength(3);
    expect(run().sha).toBe(first.sha);
  });

  it('squash gives one parent', () => {
    const store = open();
    const res = store.merge(spec.id, { base: 'main', head: 'feature/a', message: 'Squash a', method: 'squash', at });
    if (!res.ok) throw new Error('expected a clean merge');
    expect(git(store.repoDir(spec.id), 'rev-list', '--parents', '-n', '1', res.sha).split(' ')).toHaveLength(2);
  });

  it('reports a conflict and leaves the base where it was', () => {
    const store = open();
    const before = store.branches(spec.id).get('main');
    const clean = store.merge(spec.id, { base: 'main', head: 'feature/c', message: 'Merge c', at });
    expect(clean.ok).toBe(true);
    const a = store.merge(spec.id, { base: 'main', head: 'feature/a', message: 'Merge a', at });
    expect(a.ok).toBe(false);
    expect(a).toEqual({ ok: false, reason: 'conflict' });
    expect(store.branches(spec.id).get('main')).not.toBe(before);
  });

  it('says so for a branch that is not there', () => {
    expect(open().merge(spec.id, { base: 'main', head: 'nope', message: 'x', at })).toEqual({ ok: false, reason: 'unknown-ref' });
  });

  it('a merge in one store never shows in another', () => {
    const a = open();
    const b = open();
    a.merge(spec.id, { base: 'main', head: 'feature/c', message: 'Merge c', at });
    expect(b.branches(spec.id).get('main')).not.toBe(a.branches(spec.id).get('main'));
    expect(git(b.repoDir(spec.id), 'rev-parse', 'main')).toBe(b.branches(spec.id).get('main'));
  });
});

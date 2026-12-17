import type { ChangedPath } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { BLOB_KINDS, MAX_BLOB_FILES, planBlobs } from '../domain/blob-plan.js';

// F17 T013 (AC-F17-4.1): which files of a PR the content check may read, from the changed paths alone.

const f = (path: string, status: ChangedPath['status'] = 'modified', oldPath?: string): ChangedPath =>
  ({ path, status, additions: 1, deletions: 1, revisionId: 'r1', ...(oldPath === undefined ? {} : { oldPath }) });

describe('the files to read', () => {
  it('reads only manifests, lockfiles and CI configuration, never source, tests, docs or anything else', () => {
    const { read, skipped } = planBlobs([
      f('src/a.ts'), f('src/a.test.ts'), f('README.md'), f('assets/logo.png'), f('vendor/x/package.json'), f('scripts/postinstall.js'), f('migrations/0001.sql'),
      f('package.json'), f('package-lock.json'), f('.github/workflows/ci.yml'),
    ]);
    expect(read.map((x) => [x.path, x.kind])).toEqual([['.github/workflows/ci.yml', 'ci-config'], ['package.json', 'manifest'], ['package-lock.json', 'lockfile']]);
    expect(skipped).toEqual([]);
    expect(new Set(read.map((x) => x.kind))).toEqual(new Set(BLOB_KINDS.filter((k) => read.some((x) => x.kind === k))));
  });

  it('reads a new file at the head only, a modified one at both ends, a removed one at neither, a lockfile at the head only', () => {
    const { read } = planBlobs([f('package.json', 'added'), f('Cargo.toml', 'modified'), f('go.mod', 'removed'), f('yarn.lock', 'modified'), f('azure-pipelines.yml', 'renamed', 'old-pipeline.yml')]);
    const by = Object.fromEntries(read.map((x) => [x.path, [x.wantHead, x.wantBase, x.basePath]]));
    expect(by).toEqual({
      'package.json': [true, false, 'package.json'],
      'Cargo.toml': [true, true, 'Cargo.toml'],
      'go.mod': [false, false, 'go.mod'],
      'yarn.lock': [true, false, 'yarn.lock'],
      'azure-pipelines.yml': [true, true, 'old-pipeline.yml'],
    });
  });

  it('puts CI configuration first, then manifests, then lockfiles, and leaves out what does not fit', () => {
    const many = Array.from({ length: MAX_BLOB_FILES + 3 }, (_, i) => f(`pkg${String(i).padStart(2, '0')}/package.json`));
    const { read, skipped } = planBlobs([f('package-lock.json'), ...many, f('.github/workflows/z.yml')]);
    expect(read).toHaveLength(MAX_BLOB_FILES);
    expect(read[0]?.kind).toBe('ci-config');
    expect(read.some((x) => x.kind === 'lockfile')).toBe(false);
    expect(skipped).toHaveLength(MAX_BLOB_FILES + 5 - MAX_BLOB_FILES);
    expect(skipped.some((x) => x.kind === 'lockfile')).toBe(true);
  });
});

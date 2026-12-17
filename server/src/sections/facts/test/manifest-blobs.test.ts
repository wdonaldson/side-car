import type { ChangedPath, PrKey, PullRequestDetail } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createManifestBlobs, type BlobReader } from '../adapters/manifest-blobs.js';
import { MAX_BLOB_BYTES, MAX_BLOB_FILES } from '../domain/blob-plan.js';

// F17 T013 (AC-F17-4.1): the blob reader's rules, over a fake connector: what is asked for, once per head commit, the budget,
// and "unknown, never false" when a blob cannot be read. The mocks of both platforms are used in server/test/manifest-blobs.test.ts.

const PR = 'gh:github.com/acme/api#7' as PrKey;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
/** Under 10% of the allowance left, as sync's rule reads it. */
const low = (b: { remaining: number; limit?: number }): boolean => b.limit !== undefined && (b.remaining / b.limit) * 100 < 10;
const err = (code: string): Error => Object.assign(new Error(code), { code });

const file = (path: string, status: ChangedPath['status'] = 'modified'): ChangedPath => ({ path, status, additions: 1, deletions: 1, revisionId: 'h1' });
function detail(headSha: string, files: ChangedPath[]): PullRequestDetail {
  return {
    prKey: PR, repo: 'acme/api', baseRef: 'main', headSha, files, revisions: [{ revisionId: 'h1', kind: 'head-sha', sha: headSha, pushedAt: 1, forcePush: false }],
  } as unknown as PullRequestDetail;
}

interface Rig {
  calls: [string, string, string][];
  budget: { remaining: number; limit: number; resetAt: number };
  /** When set, the budget the connector reports, asked once per request. */
  budgetNow?: () => { remaining: number; limit: number; resetAt: number };
  store: { detail: PullRequestDetail | undefined };
  files: Record<string, string | Uint8Array | Error>;
  blobs: ReturnType<typeof createManifestBlobs>;
}
function rig(files: ChangedPath[], content: Rig['files'] = {}): Rig {
  const r: Rig = { calls: [], budget: { remaining: 5000, limit: 5000, resetAt: 0 }, store: { detail: detail('head1', files) }, files: content, blobs: undefined as never };
  const reader: BlobReader = {
    getFileContent: (repo, ref, path) => {
      r.calls.push([repo, ref, path]);
      const v = r.files[`${ref}:${path}`] ?? r.files[path];
      if (v === undefined) return Promise.reject(err('not-found'));
      if (v instanceof Error) return Promise.reject(v);
      return Promise.resolve(typeof v === 'string' ? enc(v) : v);
    },
    rateBudget: () => r.budgetNow?.() ?? r.budget,
  };
  r.blobs = createManifestBlobs({
    prs: { get: () => Promise.resolve(r.store.detail === undefined ? undefined : { detail: r.store.detail, sourceId: 'gh:github.com', scopeKey: 'x', fetchedAt: 0, staleSince: null }) },
    reader: () => reader,
    belowReserve: low,
  });
  return r;
}

describe('what is fetched', () => {
  it('asks only for manifest, lockfile and CI config blobs: head for each, base for the manifest and CI config that existed', async () => {
    const r = rig(
      [file('src/a.ts'), file('README.md'), file('package.json'), file('package-lock.json'), file('.github/workflows/ci.yml'), file('docs/new.md', 'added')],
      { 'head1:package.json': '{"a":2}', 'main:package.json': '{"a":1}', 'head1:package-lock.json': '{}', 'head1:.github/workflows/ci.yml': 'on: push', 'main:.github/workflows/ci.yml': 'on: pull_request' },
    );
    const out = await r.blobs.read(PR);
    expect(r.calls.map(([repo, ref, path]) => `${repo}@${ref}:${path}`).sort()).toEqual([
      'acme/api@head1:.github/workflows/ci.yml', 'acme/api@head1:package-lock.json', 'acme/api@head1:package.json', 'acme/api@main:.github/workflows/ci.yml', 'acme/api@main:package.json',
    ]);
    expect(out?.complete).toBe(true);
    const pkg = out?.files.find((x) => x.path === 'package.json');
    expect(pkg?.head).toEqual({ state: 'text', text: '{"a":2}' });
    expect(pkg?.base).toEqual({ state: 'text', text: '{"a":1}' });
    expect(out?.files.find((x) => x.path === 'package-lock.json')?.base).toEqual({ state: 'skipped' });
  });

  it('reads a removed file at neither end and a new file at the head only, with no base to compare', async () => {
    const r = rig([file('go.mod', 'removed'), file('package.json', 'added')], { 'head1:package.json': '{}' });
    const out = await r.blobs.read(PR);
    expect(r.calls).toEqual([['acme/api', 'head1', 'package.json']]);
    expect(out?.files.find((x) => x.path === 'go.mod')).toMatchObject({ head: { state: 'skipped' }, base: { state: 'skipped' } });
    expect(out?.files.find((x) => x.path === 'package.json')).toMatchObject({ head: { state: 'text' }, base: { state: 'absent' } });
  });

  it('reads nothing for a PR with no such files, and nothing for a PR the cache does not hold', async () => {
    const r = rig([file('src/a.ts'), file('README.md')]);
    expect(await r.blobs.read(PR)).toMatchObject({ complete: true, files: [] });
    expect(r.calls).toEqual([]);
    r.store.detail = undefined;
    expect(await r.blobs.read(PR)).toBeUndefined();
  });

  it('reads at most the cap per PR and says the rest were not read', async () => {
    const files = Array.from({ length: MAX_BLOB_FILES + 2 }, (_, i) => file(`p${String(i).padStart(2, '0')}/package.json`, 'added'));
    const r = rig(files, Object.fromEntries(files.map((x) => [x.path, '{}'])));
    const out = await r.blobs.read(PR);
    expect(r.calls).toHaveLength(MAX_BLOB_FILES);
    expect(out?.complete).toBe(false);
    expect(out?.files.filter((x) => x.head.state === 'unknown' && x.head.reason === 'too-many')).toHaveLength(2);
  });
});

describe('once per head commit', () => {
  it('answers a second read of the same head from memory, and reads again after a push', async () => {
    const r = rig([file('package.json', 'added')], { 'package.json': '{}' });
    await r.blobs.read(PR);
    await r.blobs.read(PR);
    expect(r.calls).toHaveLength(1);
    r.store.detail = detail('head2', [file('package.json', 'added')]);
    await r.blobs.read(PR);
    expect(r.calls).toHaveLength(2);
    expect(r.calls[1]?.[1]).toBe('head2');
  });

  it('reads again when the PR is retargeted at the same head, and takes the new base', async () => {
    const r = rig([file('package.json')], { 'head1:package.json': '{"v":2}', 'main:package.json': '{"v":0}', 'release:package.json': '{"v":1}' });
    const first = await r.blobs.read(PR);
    expect(first?.files[0]?.base).toEqual({ state: 'text', text: '{"v":0}' });
    r.store.detail = { ...(r.store.detail as PullRequestDetail), baseRef: 'release' };
    const again = await r.blobs.read(PR);
    expect(again?.files[0]?.base).toEqual({ state: 'text', text: '{"v":1}' });
    expect(r.calls.filter(([, ref]) => ref === 'release')).toHaveLength(1);
    await r.blobs.read(PR);
    expect(r.calls.filter(([, ref]) => ref === 'release')).toHaveLength(1);
  });

  it('shares one read between callers that ask at the same time', async () => {
    const r = rig([file('package.json', 'added')], { 'package.json': '{}' });
    await Promise.all([r.blobs.read(PR), r.blobs.read(PR), r.blobs.read(PR)]);
    expect(r.calls).toHaveLength(1);
  });
});

describe('inside the budget, and unknown rather than false', () => {
  it('stops when what is left is under the share kept for the user, leaves the rest unknown and tries again later', async () => {
    const r = rig([file('package.json', 'added'), file('Cargo.toml', 'added')], { 'package.json': '{}', 'Cargo.toml': '' });
    r.budget.remaining = 100; // 2% of 5000, under the 10% kept
    const out = await r.blobs.read(PR);
    expect(r.calls).toEqual([]);
    expect(out).toMatchObject({ complete: false, stopped: 'budget' });
    expect(out?.files.every((x) => x.head.state === 'unknown' && x.head.reason === 'budget')).toBe(true);
    r.budget.remaining = 4000;
    const later = await r.blobs.read(PR);
    expect(later?.complete).toBe(true);
    expect(r.calls).toHaveLength(2);
  });

  it('stops at the request that finds the budget gone, keeping what it already read', async () => {
    const r = rig([file('.github/workflows/ci.yml', 'added'), file('package.json', 'added')], { '.github/workflows/ci.yml': 'on: push', 'package.json': '{}' });
    // Room for the first request; under the reserve for the second.
    r.budgetNow = () => ({ remaining: r.calls.length === 0 ? 4000 : 10, limit: 5000, resetAt: 0 });
    const out = await r.blobs.read(PR);
    expect(r.calls).toHaveLength(1);
    expect(out?.stopped).toBe('budget');
    expect(out?.files[0]?.head.state).toBe('text');
    expect(out?.files[1]?.head).toEqual({ state: 'unknown', reason: 'budget' });
  });

  it('stops on a rate limit and on any other failure, and never turns a blob it could not read into "absent"', async () => {
    const limited = rig([file('package.json', 'added'), file('Cargo.toml', 'added')], { 'Cargo.toml': err('rate-limited'), 'package.json': '' });
    const a = await limited.blobs.read(PR);
    expect(a).toMatchObject({ complete: false, stopped: 'rate-limited' });
    expect(limited.calls).toHaveLength(1);
    expect(a?.files.map((x) => x.head)).toEqual([{ state: 'unknown', reason: 'rate-limited' }, { state: 'unknown', reason: 'rate-limited' }]);

    const down = rig([file('package.json', 'added')], { 'package.json': err('unreachable') });
    expect(await down.blobs.read(PR)).toMatchObject({ complete: false, stopped: 'failed', files: [{ head: { state: 'unknown', reason: 'failed' } }] });
  });

  it('does not keep an answer that stopped early, but keeps one that is complete', async () => {
    const r = rig([file('package.json', 'added')], { 'package.json': err('rate-limited') });
    await r.blobs.read(PR);
    await r.blobs.read(PR);
    expect(r.calls).toHaveLength(2);
    r.files['package.json'] = '{}';
    await r.blobs.read(PR);
    await r.blobs.read(PR);
    expect(r.calls).toHaveLength(3);
  });

  it('reads a head the platform cannot find as unknown, and a base it cannot find as absent', async () => {
    const r = rig([file('package.json'), file('Cargo.toml')], { 'head1:Cargo.toml': '[package]' });
    const out = await r.blobs.read(PR);
    expect(out?.files.find((x) => x.path === 'package.json')).toMatchObject({ head: { state: 'unknown', reason: 'failed' } });
    expect(out?.files.find((x) => x.path === 'Cargo.toml')).toMatchObject({ head: { state: 'text' }, base: { state: 'absent' } });
    expect(out?.complete).toBe(false);
  });

  it('leaves a blob that is too large or not text unknown, without stopping the rest', async () => {
    const r = rig([file('package.json', 'added'), file('Cargo.toml', 'added'), file('go.mod', 'added')], {
      'package.json': new Uint8Array(MAX_BLOB_BYTES + 1).fill(97), 'Cargo.toml': new Uint8Array([97, 0, 98]), 'go.mod': 'module x',
    });
    const out = await r.blobs.read(PR);
    const by = Object.fromEntries((out?.files ?? []).map((x) => [x.path, x.head]));
    expect(by).toEqual({
      'package.json': { state: 'unknown', reason: 'too-large' }, 'Cargo.toml': { state: 'unknown', reason: 'binary' }, 'go.mod': { state: 'text', text: 'module x' },
    });
    expect(out?.stopped).toBeUndefined();
  });

  it('is unknown, not empty, when the source has no connector now', async () => {
    const r = rig([file('package.json', 'added')]);
    const blobs = createManifestBlobs({
      prs: { get: () => Promise.resolve({ detail: r.store.detail as PullRequestDetail, sourceId: 'gh:github.com', scopeKey: 'x', fetchedAt: 0, staleSince: null }) },
      reader: () => undefined,
      belowReserve: low,
    });
    expect(await blobs.read(PR)).toMatchObject({ complete: false, stopped: 'failed', files: [{ head: { state: 'unknown' } }] });
  });
});

import type { ChangedPath, PrKey, PullRequestDetail } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { runnerSlowness } from '@prdash/core/testing';
import { createManifestBlobs } from '../adapters/manifest-blobs.js';
import { checkContent } from '../domain/content-check.js';
import { currentFiles } from '../domain/current-files.js';
import { dependencyNames, installHooks } from '../domain/manifests.js';
import { scanAddedLines } from '../domain/secrets.js';

// F17 T014: the text the content check reads is hostile (a PR's files are chosen by its author). Every pattern it applies to a line
// finishes fast on the shapes that make a backtracking regular expression slow: one 16 KB line made of a repeated fragment. The limit
// is generous for a slow runner, and a time is the best of up to three runs, divided by how slow the machine is when that is over the limit; the pattern this replaced took half a minute on the first of them.

const SIZE = 16 * 1024;
const LIMIT_MS = 1500;
const rep = (fragment: string): string => fragment.repeat(Math.ceil(SIZE / fragment.length)).slice(0, SIZE);
/**
 * The time of `fn`, as the best of up to three runs (#655). A busy machine slows one run, not every run, so the best run is what the
 * pattern costs; a run past ten times the limit is a pattern that backtracks, and it is not tried again.
 */
const timed = <T>(fn: () => T): { ms: number; value: T } => {
  let best = Number.POSITIVE_INFINITY;
  let value!: T;
  for (let run = 0; run < 3; run += 1) {
    const t = performance.now();
    const result = fn();
    const ms = performance.now() - t;
    if (run === 0) value = result;
    best = Math.min(best, ms);
    if (best < LIMIT_MS || best > LIMIT_MS * 10) break;
  }
  // A run over the limit is judged against how slow this machine is at this moment (#683): the time is divided by how much slower than a
  // quiet laptop a fixed piece of other work runs now, at most three times. A pattern that backtracks takes far more than that.
  return { ms: best >= LIMIT_MS ? best / runnerSlowness() : best, value };
};

const SHAPES = ['token.', 'token', 'api_key ', 'password"', 'secret: ', 'a-', 'x.y.z.token.', '"\'"\'', '  ', '=', 'Bearer ', 'Basic ', '-----BEGIN PRIVATE KEY-----', 'eyJ', 'ghp_', 'github_pat_', 'sk-ant-', '0', 'aaaa.bbbb.cccc ', ':='];

describe('the secret scan on hostile lines', () => {
  it.each(SHAPES)('finishes quickly on a 16 KB line of %j, and on many shorter ones', (fragment) => {
    const long = timed(() => scanAddedLines(rep(fragment), undefined));
    expect(long.ms, 'one long line').toBeLessThan(LIMIT_MS);
    expect(long.value.skipped).toBe(fragment.trim() === '' ? 0 : 1); // a blank line says nothing, so it is not a line the PR added
    const many = timed(() => scanAddedLines(Array.from({ length: SIZE / 256 }, () => rep(fragment).slice(0, 255)).join('\n'), undefined));
    expect(many.ms, 'many lines').toBeLessThan(LIMIT_MS);
  });

  it('finishes quickly on a line just under the limit, where it is scanned', () => {
    for (const fragment of SHAPES) expect(timed(() => scanAddedLines(rep(fragment).slice(0, 2000), undefined)).ms, fragment).toBeLessThan(LIMIT_MS);
  });
});

describe('the manifest readers on hostile text', () => {
  const FILES = ['package.json', 'composer.json', 'requirements.txt', 'go.mod', 'Cargo.toml', 'packages.config', 'App.csproj'];
  const FRAGMENTS = ['[', '[ ', ' ', '<PackageReference ', '<package ', 'require (', 'require ', 'a = ', '[dependencies.', '{"', '// ', '#', '\t', 'x'];
  it('finish quickly on a 16 KB line of each fragment, and on 16 KB of short lines', () => {
    for (const file of FILES) {
      for (const fragment of FRAGMENTS) {
        const long = timed(() => dependencyNames(file, rep(fragment)));
        expect(long.ms, `${file} ${JSON.stringify(fragment)} long`).toBeLessThan(LIMIT_MS);
        const short = timed(() => dependencyNames(file, Array.from({ length: 512 }, () => rep(fragment).slice(0, 31)).join('\n')));
        expect(short.ms, `${file} ${JSON.stringify(fragment)} short`).toBeLessThan(LIMIT_MS);
      }
    }
    expect(timed(() => installHooks(rep('{"'))).ms).toBeLessThan(LIMIT_MS);
    // The test's own limit is not the measure: it covers 98 files and fragments, each measured up to three times, which a loaded runner can take past vitest's 5 s.
  }, 60_000);
});

describe('the Cargo.toml table header', () => {
  // A line of `[` once took time with the square of its length (#876): 16 KB cost 360 ms on a quiet laptop, which a loaded runner turned into a failure.
  // A line sixteen times as long would take over a minute that way; read in a straight pass it takes a few milliseconds on any machine.
  it('is read in a straight pass: 256 KB of "[" and of "]" finish well within the limit', () => {
    for (const fragment of ['[', ']', '[ ', '[]']) expect(timed(() => dependencyNames('Cargo.toml', fragment.repeat(262_144 / fragment.length))).ms, fragment).toBeLessThan(LIMIT_MS);
  });

  it('still reads the tables it did', () => {
    const toml = ['[package]', 'name = "x"', '[dependencies]', 'serde = "1"', '[dev-dependencies.tokio]', 'version = "1"', '[[bin]]', '[ build-dependencies ]', 'cc = "1"', '[ not closed'].join('\n');
    const read = dependencyNames('Cargo.toml', toml);
    expect(read.ok ? [...read.value].sort() : read).toEqual(['cc', 'serde', 'tokio']);
  });
});

describe('the CI configuration reader on hostile text', () => {
  const PR = 'gh:github.com/acme/api#1' as PrKey;
  const FRAGMENTS = ['curl ', 'wget ', 'curl x | ', '| sh', 'write', 'write-all', 'pull_request_target', 'group: ', '- group:', '  ', ': write '];
  it.each(FRAGMENTS)('finishes quickly on a workflow of 16 KB lines of %j', async (fragment) => {
    const text = `${rep(fragment)}\n${rep(fragment)}\n`;
    const file: ChangedPath = { path: '.github/workflows/ci.yml', status: 'added', additions: 1, deletions: 0, revisionId: 'h' };
    const detail = { prKey: PR, repo: 'acme/api', baseRef: 'main', headSha: 'h', files: [file], revisions: [{ revisionId: 'h', kind: 'head-sha', sha: 'h', pushedAt: 1, forcePush: false }] } as unknown as PullRequestDetail;
    const blobs = createManifestBlobs({
      prs: { get: () => Promise.resolve({ detail, sourceId: 's', scopeKey: 'k', fetchedAt: 0, staleSince: null }) },
      reader: () => ({ getFileContent: () => Promise.resolve(new TextEncoder().encode(text)), rateBudget: () => ({ remaining: 5000, limit: 5000, resetAt: 0 }) }),
      belowReserve: () => false,
    });
    const read = await blobs.read(PR);
    if (read === undefined) throw new Error('not cached');
    const run = timed(() => checkContent(currentFiles(detail), read));
    expect(run.ms).toBeLessThan(LIMIT_MS);
    expect(run.value.complete).toBe(fragment.trim() === ''); // lines too long to scan: unknown, not "no secret"
  });
});

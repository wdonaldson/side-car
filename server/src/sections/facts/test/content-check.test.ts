import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { ChangedPath, PrKey, PullRequestDetail } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createManifestBlobs, type BlobReader } from '../adapters/manifest-blobs.js';
import { checkContent, type ContentCheck } from '../domain/content-check.js';
import { currentFiles } from '../domain/current-files.js';

// F17 T014 (AC-F17-2.1, AC-F17-4.1): the flags and the content facts, one test per flag kind, over the PRs of the `content-check`
// scenario that both mocks serve (GitHub and Azure DevOps), a clean PR giving no flag, and the "unknown, never false" cases.
// The blob reader runs for real over a connector that answers from the scenario's own files.

interface Scenario {
  repos: { name: string; files: Record<string, string>; prs: { number: number; title: string; files: { filename: string; status: string; additions: number; deletions: number }[]; headFiles?: Record<string, string> }[] }[];
  ado: { projects: { repos: { name: string; files: Record<string, string>; prs: { id: number; iterations: { changes: { path: string; changeType: string }[] }[]; headFiles?: Record<string, string> }[] }[] }[] };
}
const scenario = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../mocks/scenarios/content-check.json', import.meta.url)), 'utf8')) as Scenario;

const STATUS: Record<string, ChangedPath['status']> = { add: 'added', edit: 'modified', delete: 'removed', rename: 'renamed' };
interface Fixture { files: ChangedPath[]; base: Record<string, string>; head: Record<string, string> }
function github(number: number): Fixture {
  const repo = scenario.repos.find((r) => r.name === 'content-lab');
  const pr = repo?.prs.find((p) => p.number === number);
  if (repo === undefined || pr === undefined) throw new Error(`no GitHub PR ${number}`);
  return { base: repo.files, head: pr.headFiles ?? {}, files: pr.files.map((f) => ({ path: f.filename, status: f.status as ChangedPath['status'], additions: f.additions, deletions: f.deletions, revisionId: 'head' })) };
}
function ado(id: number): Fixture {
  const repo = scenario.ado.projects.flatMap((p) => p.repos).find((r) => r.name === 'content-lab');
  const pr = repo?.prs.find((p) => p.id === id);
  const changes = pr?.iterations.at(-1)?.changes;
  if (repo === undefined || pr === undefined || changes === undefined) throw new Error(`no Azure DevOps PR ${id}`);
  return { base: repo.files, head: pr.headFiles ?? {}, files: changes.map((c) => ({ path: c.path.replace(/^\//, ''), status: STATUS[c.changeType] ?? 'modified', additions: 1, deletions: 0, revisionId: 'head' })) };
}

const err = (code: string): Error => Object.assign(new Error(code), { code });
const PR = 'gh:github.com/contoso/content-lab#1' as PrKey;

async function run(fx: Fixture, over: { files?: ChangedPath[]; reader?: Partial<BlobReader>; low?: boolean } = {}): Promise<ContentCheck> {
  const files = over.files ?? fx.files;
  const detail = { prKey: PR, repo: 'contoso/content-lab', baseRef: 'main', headSha: 'head', files, revisions: [{ revisionId: 'head', kind: 'head-sha', sha: 'head', pushedAt: 1, forcePush: false }] } as unknown as PullRequestDetail;
  const reader: BlobReader = {
    getFileContent: (_repo, ref, path) => {
      const text = ref === 'head' ? (fx.head[path] ?? fx.base[path]) : fx.base[path];
      return text === undefined ? Promise.reject(err('not-found')) : Promise.resolve(new TextEncoder().encode(text));
    },
    rateBudget: () => ({ remaining: 5000, limit: 5000, resetAt: 0 }),
    ...over.reader,
  };
  const blobs = createManifestBlobs({ prs: { get: () => Promise.resolve({ detail, sourceId: 's', scopeKey: 'k', fetchedAt: 0, staleSince: null }) }, reader: () => reader, belowReserve: () => over.low === true });
  const out = await blobs.read(PR);
  if (out === undefined) throw new Error('not cached');
  return checkContent(currentFiles(detail), out);
}

// GitHub number, Azure DevOps id.
const BOTH = [['GitHub', github, 0], ['Azure DevOps', ado, 2700]] as const;

describe.each(BOTH)('the content check on %s', (_name, load, offset) => {
  const fx = (n: number): Fixture => load(n + offset);

  it('flags an install script added to a manifest, and the new dependency with it @AC-F17-4.1', async () => {
    const c = await run(fx(301));
    expect(c.flags).toEqual([{ code: 'install-script', reason: 'The "postinstall" script is added.', file: 'package.json' }]);
    expect(c).toMatchObject({ newInstallScripts: true, newDependencies: 1, ciConfigChanged: false, complete: true });
  });

  it('flags a lockfile that changes without a manifest, and says nothing of dependencies @AC-F17-4.1', async () => {
    const c = await run(fx(302));
    expect(c.flags).toEqual([{ code: 'lockfile-without-manifest', reason: 'A lockfile changes and no manifest does.', file: 'package-lock.json' }]);
    expect(c).toMatchObject({ newInstallScripts: false, newDependencies: 0, codes: ['lockfile-without-manifest'] });
  });

  it('flags a binary added @AC-F17-4.1', async () => {
    const c = await run(fx(303));
    expect(c.flags).toEqual([{ code: 'binary', reason: 'A binary file is added.', file: 'tools/helper.exe' }]);
  });

  it('flags generated and vendored code @AC-F17-4.1', async () => {
    const c = await run(fx(304));
    expect(c.flags.map((f) => [f.code, f.file]).sort()).toEqual([['generated', 'dist/bundle.min.js'], ['generated', 'vendor/left-pad/index.js']]);
  });

  it('flags a CI configuration change and what it does, without quoting the file @AC-F17-4.1', async () => {
    const c = await run(fx(305));
    expect(c.ciConfigChanged).toBe(true);
    const flag = c.flags.find((f) => f.code === 'ci-config');
    expect(flag?.reason).toMatch(load === github ? /pull_request_target trigger added; write permission added/ : /a download is piped into a shell/);
    expect(flag?.reason).not.toMatch(/github\.event|curl/);
  });

  it('flags a secret-like value in a new workflow, naming the key and the line and not the value @AC-F17-4.1', async () => {
    const c = await run(fx(306));
    const flag = c.flags.find((f) => f.code === 'secret-like');
    expect(flag).toMatchObject({ file: load === github ? '.github/workflows/deploy.yml' : 'azure-pipelines.deploy.yml' });
    expect(flag?.reason).toMatch(/DEPLOY_API_KEY, line \d+/);
    expect(JSON.stringify(c)).not.toContain('sample-deploy-key');
  });

  it('gives a clean PR no flag, and the facts are known: no install script, no new dependency, no CI change @AC-F17-2.1', async () => {
    const c = await run(fx(307));
    expect(c).toEqual({ flags: [], complete: true, newInstallScripts: false, newDependencies: 0, ciConfigChanged: false, codes: [] });
  });
});

describe('unknown, never false', () => {
  it('leaves the facts that need a blob unknown when the budget stops the read, and still knows what the paths say', async () => {
    const c = await run(github(305), { low: true });
    expect(c).toMatchObject({ complete: false, newInstallScripts: 'unknown', newDependencies: 'unknown', codes: 'unknown', ciConfigChanged: true });
    expect(c.flags.map((f) => f.code)).toEqual(['ci-config']);
  });

  it('keeps a flag it found even when the check is incomplete, and does not turn the others into "no"', async () => {
    const c = await run(github(301), { reader: { getFileContent: (_r, ref, path) => (path === 'package.json' && ref === 'head' ? Promise.reject(err('rate-limited')) : Promise.resolve(new Uint8Array())) } });
    expect(c.complete).toBe(false);
    expect(c.newInstallScripts).toBe('unknown');
    expect(c.newDependencies).toBe('unknown');
    expect(c.codes).toBe('unknown');
  });

  it('reads an install script as known true from the path of an install script, even when no blob is readable', async () => {
    const c = await run(github(301), { low: true });
    expect(c.flags.some((f) => f.code === 'install-script' && f.file === 'scripts/setup.js')).toBe(false);
    const withPath = await run({ files: [], base: {}, head: {} }, { files: [{ path: 'scripts/postinstall.js', status: 'added', additions: 1, deletions: 0, revisionId: 'head' }], low: true });
    expect(withPath.newInstallScripts).toBe(true);
    expect(withPath.flags).toEqual([{ code: 'install-script', reason: 'An install script is added or changed.', file: 'scripts/postinstall.js' }]);
    expect(c.newInstallScripts).toBe('unknown');
  });

  it('cannot say how many dependencies a manifest of a format it does not read adds, so says unknown', async () => {
    const fx: Fixture = { files: [], base: { 'pom.xml': '<project/>' }, head: { 'pom.xml': '<project><dependencies/></project>' } };
    const c = await run(fx, { files: [{ path: 'pom.xml', status: 'modified', additions: 1, deletions: 0, revisionId: 'head' }] });
    expect(c.newDependencies).toBe('unknown');
    expect(c.newInstallScripts).toBe(false);
    expect(c.complete).toBe(true);
  });

  it('is unknown when a package.json does not parse, rather than "no install script"', async () => {
    const fx: Fixture = { files: [], base: { 'package.json': '{}' }, head: { 'package.json': '{ not json' } };
    const c = await run(fx, { files: [{ path: 'package.json', status: 'modified', additions: 1, deletions: 0, revisionId: 'head' }] });
    expect(c).toMatchObject({ complete: false, newInstallScripts: 'unknown', newDependencies: 'unknown' });
  });

  it('is not complete when a line was too long to scan for a secret, and says unknown, not "no secret"', async () => {
    const fx: Fixture = { files: [], base: {}, head: { 'package.json': `{"name":"x","note":"${'y'.repeat(5000)}"}` } };
    const c = await run(fx, { files: [{ path: 'package.json', status: 'added', additions: 1, deletions: 0, revisionId: 'head' }] });
    expect(c).toMatchObject({ complete: false, newInstallScripts: 'unknown', codes: 'unknown' });
  });

  it('flags the prepare and prepublish scripts npm runs on a plain install', async () => {
    for (const hook of ['prepare', 'preprepare', 'postprepare', 'prepublish']) {
      const fx: Fixture = { files: [], base: { 'package.json': '{}' }, head: { 'package.json': JSON.stringify({ scripts: { [hook]: 'node x.js' } }) } };
      const c = await run(fx, { files: [{ path: 'package.json', status: 'modified', additions: 1, deletions: 0, revisionId: 'head' }] });
      expect(c.newInstallScripts, hook).toBe(true);
      expect(c.flags[0]?.reason, hook).toBe(`The "${hook}" script is added.`);
    }
  });

  it('ignores a lockfile too large to read: nothing the check does needs it', async () => {
    const fx: Fixture = { files: [], base: {}, head: { 'package-lock.json': 'x'.repeat(300 * 1024), 'package.json': '{}' } };
    const c = await run(fx, { files: ['package-lock.json', 'package.json'].map((path) => ({ path, status: 'modified' as const, additions: 1, deletions: 0, revisionId: 'head' })) });
    expect(c).toMatchObject({ complete: true, newInstallScripts: false, codes: [] });
  });

  it('counts a manifest whose base the platform cannot find as all new', async () => {
    const fx: Fixture = { files: [], base: {}, head: { 'package.json': '{"dependencies":{"a":"1","b":"1"}}' } };
    const c = await run(fx, { files: [{ path: 'package.json', status: 'modified', additions: 1, deletions: 0, revisionId: 'head' }] });
    expect(c.newDependencies).toBe(2);
  });

  it('flags a changed install script, not one that is unchanged', async () => {
    const was = '{"scripts":{"postinstall":"node a.js"}}';
    const file = [{ path: 'package.json', status: 'modified' as const, additions: 1, deletions: 0, revisionId: 'head' }];
    const same = await run({ files: [], base: { 'package.json': was }, head: { 'package.json': was } }, { files: file });
    expect(same.newInstallScripts).toBe(false);
    const changed = await run({ files: [], base: { 'package.json': was }, head: { 'package.json': '{"scripts":{"postinstall":"node b.js"}}' } }, { files: file });
    expect(changed.flags).toEqual([{ code: 'install-script', reason: 'The "postinstall" script is changed.', file: 'package.json' }]);
  });
});

describe('no AI input in the section', () => {
  it('imports nothing from agent-runner, and no source file of the section names an engine or a model', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const sources: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { if (name !== 'test') walk(p); } else if (p.endsWith('.ts')) sources.push(p);
      }
    };
    walk(root);
    expect(sources.length).toBeGreaterThan(8);
    for (const p of sources) {
      const text = readFileSync(p, 'utf8');
      expect(text, p).not.toMatch(/from\s+['"][^'"]*agent-runner/);
      expect(text, p).not.toMatch(/\bai\.[a-z]+\b/);
    }
  });
});

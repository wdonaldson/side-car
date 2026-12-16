import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Real git repositories for the mocks (ADR-0022): synthetic history built deterministically from what a scenario
 * describes, kept as bare repos, and served over smart HTTP by `git http-backend`. Clone, fetch and worktrees work
 * against them for real. The code in them is made up from file names and line counts; it is never anyone's code.
 */

export interface ChangeSpec {
  path: string;
  status?: 'added' | 'modified' | 'removed' | 'renamed';
  /** For `renamed`: where the file was. */
  previousPath?: string;
  additions?: number;
  deletions?: number;
}

export interface BranchSpec {
  name: string;
  /** The branch this one starts from: the default branch, or another PR's branch (a stacked PR). */
  from?: string;
  changes: readonly ChangeSpec[];
  message?: string;
}

export interface RepoSpec {
  /** `org/name` or `project/name`: how the mock names the repo. */
  id: string;
  defaultBranch: string;
  /** Files on the default branch, by path (no leading slash). */
  files: Readonly<Record<string, string>>;
  branches: readonly BranchSpec[];
  /** Extra refs that point at a branch's tip, such as `refs/pull/101/head`. */
  extraRefs?: readonly { ref: string; branch: string }[];
}

const AUTHOR = 'Mock Author <mock@example.invalid>';
const BASE_TIME = Date.UTC(2026, 0, 1) / 1000;
/** Git runs with no user or system configuration, so signing, hooks and templates cannot change a sha. */
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export const dirNameOf = (repoId: string): string => `${repoId.replace(/[^A-Za-z0-9._-]/g, '__')}.git`;

function git(cwd: string, args: readonly string[], input?: string, env: NodeJS.ProcessEnv = GIT_ENV): { status: number; stdout: string; stderr: string } {
  const r = spawnSync('git', args, { cwd, env, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw r.error;
  return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
}
function mustGit(cwd: string, args: readonly string[], input?: string, env?: NodeJS.ProcessEnv): string {
  const r = git(cwd, args, input, env);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

// ---- synthetic content -----------------------------------------------------------------------

const lines = (path: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${path}: line ${i + 1}`);

/** A change to a file's lines: `deletions` lines go from the top of the file, `additions` new ones take their place. */
function change(current: string[], branch: string, path: string, additions: number, deletions: number): string[] {
  const at = Math.min(2, current.length);
  const next = [...current];
  next.splice(at, Math.min(deletions, next.length - at), ...Array.from({ length: additions }, (_, i) => `${path}: ${branch} change ${i + 1}`));
  return next;
}

interface Plan { name: string; parent: string; changes: ChangeSpec[]; message: string }

/** Branches ordered so each comes after the one it starts from; an unknown parent means the default branch. */
function order(spec: RepoSpec): Plan[] {
  const known = new Set<string>([spec.defaultBranch, ...spec.branches.map((b) => b.name)]);
  const left = spec.branches.map((b) => ({
    name: b.name,
    parent: b.from !== undefined && known.has(b.from) && b.from !== b.name ? b.from : spec.defaultBranch,
    changes: [...b.changes],
    message: b.message ?? `Change on ${b.name}`,
  }));
  const done = new Set<string>([spec.defaultBranch]);
  const out: Plan[] = [];
  while (left.length > 0) {
    const i = left.findIndex((b) => done.has(b.parent));
    // A cycle: start the first one from the default branch instead.
    const [next] = left.splice(i === -1 ? 0 : i, 1);
    if (!next) break;
    if (i === -1) next.parent = spec.defaultBranch;
    done.add(next.name);
    out.push(next);
  }
  return out;
}

const q = (path: string): string => (/[\s"\\]/.test(path) ? `"${path.replace(/["\\]/g, '\\$&')}"` : path);

/** The `git fast-import` stream for a repo. The same spec always gives the same stream, so the same shas. */
export function fastImportStream(spec: RepoSpec): string {
  const plans = order(spec);
  for (const ref of [spec.defaultBranch, ...plans.map((p) => p.name)]) {
    if (!SAFE_REF.test(ref) || ref.includes('..') || ref.endsWith('/') || ref.endsWith('.lock')) throw new Error(`Unsafe branch name "${ref}" in ${spec.id}`);
  }

  // Files a branch changes must already exist where it starts, so they go into the first commit.
  const trees = new Map<string, Set<string>>();
  const needs = new Map<string, number>();
  const base = new Set(Object.keys(spec.files));
  trees.set(spec.defaultBranch, base);
  for (const p of plans) {
    const tree = new Set(trees.get(p.parent) ?? base);
    for (const c of p.changes) {
      const status = c.status ?? 'modified';
      const before = status === 'renamed' ? (c.previousPath ?? c.path) : c.path;
      if (status !== 'added' && !tree.has(before)) {
        needs.set(before, Math.max(needs.get(before) ?? 0, (c.deletions ?? 1) + 8));
        base.add(before);
        tree.add(before);
      }
      if (status === 'removed') tree.delete(c.path);
      else if (status === 'renamed') { tree.delete(before); tree.add(c.path); }
      else tree.add(c.path);
    }
    trees.set(p.name, tree);
  }
  // `base` grew while planning; trees copied earlier would miss those files, so replay with it final.
  const content = new Map<string, Map<string, string[]>>();
  const first = new Map<string, string[]>();
  for (const [path, text] of Object.entries(spec.files)) first.set(path, text.split('\n'));
  for (const [path, n] of needs) if (!first.has(path)) first.set(path, lines(path, n));
  content.set(spec.defaultBranch, first);

  const out: string[] = [];
  let mark = 0;
  const marks = new Map<string, number>();
  const commit = (branch: string, parent: string | undefined, when: number, message: string, body: string[]): void => {
    const id = ++mark;
    marks.set(branch, id);
    out.push(`commit refs/heads/${branch}`, `mark :${id}`, `author ${AUTHOR} ${when} +0000`, `committer ${AUTHOR} ${when} +0000`);
    out.push(`data ${Buffer.byteLength(message)}`, message);
    if (parent !== undefined) out.push(`from :${marks.get(parent) ?? 0}`);
    out.push(...body);
    out.push('');
  };
  const put = (path: string, text: string[]): string[] => {
    const data = text.join('\n').replace(/\n*$/, '\n');
    return [`M 100644 inline ${q(path)}`, `data ${Buffer.byteLength(data)}`, data.slice(0, -1)];
  };

  commit(spec.defaultBranch, undefined, BASE_TIME, 'Initial import', [...first].flatMap(([path, text]) => put(path, text)));
  plans.forEach((p, idx) => {
    const files = new Map([...(content.get(p.parent) ?? first)].map(([k, v]) => [k, [...v]]));
    const body: string[] = [];
    for (const c of p.changes) {
      const status = c.status ?? 'modified';
      const before = status === 'renamed' ? (c.previousPath ?? c.path) : c.path;
      if (status === 'removed') {
        files.delete(c.path);
        body.push(`D ${q(c.path)}`);
        continue;
      }
      const current = status === 'added' ? [] : (files.get(before) ?? lines(before, 8));
      const next = status === 'added'
        ? lines(c.path, Math.max(c.additions ?? 3, 1))
        : change(current, p.name, c.path, c.additions ?? (status === 'renamed' ? 0 : 3), c.deletions ?? (status === 'renamed' ? 0 : 1));
      if (status === 'renamed') {
        files.delete(before);
        body.push(`D ${q(before)}`);
      }
      files.set(c.path, next);
      body.push(...put(c.path, next));
    }
    content.set(p.name, files);
    commit(p.name, p.parent, BASE_TIME + (idx + 1) * 60, p.message, body);
  });
  out.push('done', '');
  return out.join('\n');
}

/** Builds one bare repo for the spec in `dir`. */
export function buildRepo(spec: RepoSpec, dir: string): void {
  mkdirSync(dir, { recursive: true });
  mustGit(dir, ['init', '--bare', '--quiet', `--initial-branch=${spec.defaultBranch}`, '.']);
  mustGit(dir, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);
  mustGit(dir, ['config', 'http.receivepack', 'false']);
  mustGit(dir, ['config', 'gc.auto', '0']);
  mustGit(dir, ['fast-import', '--quiet', '--done'], fastImportStream(spec));
  for (const e of spec.extraRefs ?? []) {
    const sha = mustGit(dir, ['rev-parse', '--verify', `refs/heads/${e.branch}`]).trim();
    mustGit(dir, ['update-ref', e.ref, sha]);
  }
}

// ---- the store -------------------------------------------------------------------------------

export interface MergeRequest {
  base: string;
  head: string;
  message: string;
  /** `merge` makes a commit with two parents; `squash` and `rebase` make one with the base as its only parent. */
  method?: 'merge' | 'squash' | 'rebase';
  /** The commit time; the mock's clock, so it is the same on every run. */
  at: Date;
}
export type MergeResult = { ok: true; sha: string } | { ok: false; reason: 'conflict' | 'unknown-ref' };

/** The repos of one running mock: a private copy of the built fixture, so a merge never reaches another test. */
export class GitStore {
  readonly #branches = new Map<string, Map<string, string>>();

  constructor(readonly dir: string, private readonly specs: readonly RepoSpec[]) {
    for (const s of specs) this.#read(s.id);
  }

  #read(repoId: string): void {
    const out = mustGit(join(this.dir, dirNameOf(repoId)), ['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads']);
    this.#branches.set(
      repoId,
      new Map(out.split('\n').filter((l) => l !== '').map((l) => [l.slice(0, l.lastIndexOf(' ')), l.slice(l.lastIndexOf(' ') + 1)] as const)),
    );
  }

  has(repoId: string): boolean {
    return this.#branches.has(repoId);
  }

  /** Branch tip shas for a repo. */
  branches(repoId: string): ReadonlyMap<string, string> {
    return this.#branches.get(repoId) ?? new Map();
  }

  repoDir(repoId: string): string {
    return join(this.dir, dirNameOf(repoId));
  }

  /** Merges `head` into `base` in the repo, moving the `base` branch. */
  merge(repoId: string, req: MergeRequest): MergeResult {
    const dir = this.repoDir(repoId);
    const base = this.branches(repoId).get(req.base);
    const head = this.branches(repoId).get(req.head);
    if (base === undefined || head === undefined) return { ok: false, reason: 'unknown-ref' };
    const tree = git(dir, ['merge-tree', '--write-tree', '--no-messages', base, head]);
    if (tree.status !== 0) return { ok: false, reason: 'conflict' };
    const when = `${Math.floor(req.at.getTime() / 1000)} +0000`;
    const env = { ...GIT_ENV, GIT_AUTHOR_NAME: 'Mock Author', GIT_AUTHOR_EMAIL: 'mock@example.invalid', GIT_COMMITTER_NAME: 'Mock Author', GIT_COMMITTER_EMAIL: 'mock@example.invalid', GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when };
    const parents = (req.method ?? 'merge') === 'merge' ? ['-p', base, '-p', head] : ['-p', base];
    const sha = mustGit(dir, ['commit-tree', tree.stdout.split('\n')[0] ?? '', ...parents, '-m', req.message], undefined, env).trim();
    mustGit(dir, ['update-ref', `refs/heads/${req.base}`, sha, base]);
    this.#branches.get(repoId)?.set(req.base, sha);
    return { ok: true, sha };
  }

  dispose(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }

  /** The specs this store was built from. */
  get repos(): readonly RepoSpec[] {
    return this.specs;
  }
}

const CACHE = join(tmpdir(), `prdash-mock-git-${process.getuid?.() ?? 0}`);

/** Builds the repos (once per distinct set of specs on this machine), then makes a private copy for the caller. */
export function openGitStore(specs: readonly RepoSpec[]): GitStore {
  const key = createHash('sha1').update(JSON.stringify(specs)).digest('hex').slice(0, 16);
  const built = join(CACHE, key);
  if (!existsSync(built)) {
    mkdirSync(CACHE, { recursive: true });
    const tmp = mkdtempSync(join(CACHE, `${key}.build-`));
    try {
      for (const s of specs) buildRepo(s, join(tmp, dirNameOf(s.id)));
      renameSync(tmp, built);
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true });
      // Another process may have finished the same build first.
      if (!existsSync(built)) throw e;
    }
  }
  const dir = mkdtempSync(join(tmpdir(), 'prdash-mock-repos-'));
  cpSync(built, dir, { recursive: true });
  return new GitStore(dir, specs);
}

// ---- smart HTTP ------------------------------------------------------------------------------

export interface GitHttpRequest {
  method: string;
  /** What follows the repo in the URL: `/info/refs`, `/git-upload-pack`. */
  subpath: string;
  query: string;
  headers: Readonly<Record<string, string | undefined>>;
  body?: Buffer;
}
export interface GitHttpResponse { status: number; headers: Record<string, string>; body: Buffer }

/** Does this request only read (a clone, a fetch)? A push is `git-receive-pack`, which the mocks never accept. */
export const isGitFetch = (subpath: string, query: string): boolean =>
  subpath === '/git-upload-pack' || (subpath === '/info/refs' && /(?:^|&)service=git-upload-pack(?:&|$)/.test(query));

/** Runs `git http-backend` for one request. The repo must be in the store. */
export function gitHttp(store: GitStore, repoId: string, req: GitHttpRequest): Promise<GitHttpResponse> {
  const env: NodeJS.ProcessEnv = {
    ...GIT_ENV,
    GIT_PROJECT_ROOT: store.dir,
    GIT_HTTP_EXPORT_ALL: '1',
    PATH_INFO: `/${dirNameOf(repoId)}${req.subpath}`,
    REQUEST_METHOD: req.method,
    QUERY_STRING: req.query,
    REMOTE_ADDR: '127.0.0.1',
    ...(req.headers['content-type'] === undefined ? {} : { CONTENT_TYPE: req.headers['content-type'] }),
    ...(req.headers['git-protocol'] === undefined ? {} : { GIT_PROTOCOL: req.headers['git-protocol'], HTTP_GIT_PROTOCOL: req.headers['git-protocol'] }),
    ...(req.headers['content-encoding'] === undefined ? {} : { HTTP_CONTENT_ENCODING: req.headers['content-encoding'] }),
    ...(req.body === undefined ? {} : { CONTENT_LENGTH: String(req.body.length) }),
  };
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['http-backend'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.on('error', reject);
    child.on('close', () => {
      const all = Buffer.concat(chunks);
      const split = all.indexOf('\r\n\r\n');
      const head = (split === -1 ? all : all.subarray(0, split)).toString('latin1');
      const headers: Record<string, string> = {};
      let status = 200;
      for (const line of head.split(/\r?\n/)) {
        const i = line.indexOf(':');
        if (i === -1) continue;
        const name = line.slice(0, i).toLowerCase();
        const value = line.slice(i + 1).trim();
        if (name === 'status') status = Number.parseInt(value, 10) || 200;
        else headers[name] = value;
      }
      resolve({ status, headers, body: split === -1 ? Buffer.alloc(0) : all.subarray(split + 4) });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(req.body);
  });
}

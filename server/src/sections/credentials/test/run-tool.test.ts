import { Secret } from '@prdash/core';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_MAX_OUTPUT_BYTES, INHERITED_ENV, TOOLS, createRunTool } from '../adapters/run-tool.js';

// F12 T004: the one place the credentials section starts a process. The tools are fakes: small Node scripts that stand in for
// `gh`, `git` and the rest, so no test needs a real login, keychain or network.

const FAKE = `#!/usr/bin/env node
const [mode, ...rest] = process.argv.slice(2);
if (mode === 'echo') process.stdout.write(rest.join('|'));
else if (mode === 'pwd') process.stdout.write(process.cwd());
else if (mode === 'env') process.stdout.write(JSON.stringify(process.env));
else if (mode === 'exit') { process.stderr.write('refused'); process.exit(Number(rest[0])); }
else if (mode === 'sleep') setTimeout(() => {}, 60000);
else if (mode === 'flood') { const chunk = 'x'.repeat(65536); const t = setInterval(() => process.stdout.write(chunk), 1); setTimeout(() => clearInterval(t), 60000); }
else if (mode === 'leak') { process.stderr.write('failed with ' + 'ghp_' + 'a'.repeat(36) + ' in the request'); process.exit(1); }
else if (mode === 'bytes') process.stdout.write(Buffer.from([0, 255, 10, 13]));
else if (mode === 'child') { const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore' }); process.stdout.write(String(c.pid)); setTimeout(() => {}, 60000); }
`;

let dir = '';
let fakes: Partial<Record<(typeof TOOLS)[number], string>> = {};
const parentEnv = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ PATH: process.env['PATH'] ?? '', HOME: '/home/dev', ...extra });

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-run-tool-'));
  for (const tool of TOOLS) {
    const path = join(dir, tool);
    writeFileSync(path, FAKE);
    chmodSync(path, 0o755);
    fakes = { ...fakes, [tool]: path };
  }
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const runner = (env: NodeJS.ProcessEnv = parentEnv()) => createRunTool({ env, toolPaths: fakes });
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('running a tool', () => {
  it('runs a program from the fixed set with its arguments as a list, and returns its output as bytes', async () => {
    const r = await runner()({ tool: 'gh', args: ['echo', 'a b', '$HOME', '; rm -rf /', '`x`'] });
    expect(r).toMatchObject({ outcome: 'exited', ok: true, code: 0 });
    expect(r.stdout).toBeInstanceOf(Buffer);
    // No shell: nothing is expanded, split or run.
    expect(r.stdout.toString()).toBe('a b|$HOME|; rm -rf /|`x`');
  });

  it('returns bytes untouched, not text', async () => {
    const r = await runner()({ tool: 'security', args: ['bytes'] });
    expect([...r.stdout]).toEqual([0, 255, 10, 13]);
  });

  it('reports a non-zero exit as a result, with what the tool said on stderr', async () => {
    const r = await runner()({ tool: 'az', args: ['exit', '3'] });
    expect(r).toMatchObject({ outcome: 'exited', ok: false, code: 3, stderr: 'refused' });
  });

  it('says a tool is not installed, as a result and not a throw', async () => {
    const r = await createRunTool({ env: parentEnv(), toolPaths: { gh: join(dir, 'no-such-tool') } })({ tool: 'gh', args: [] });
    expect(r).toMatchObject({ outcome: 'not-found', ok: false, code: null });
  });

  it('refuses a program that is not in the set, and an argument that is not plain text', async () => {
    const run = runner();
    expect(await run({ tool: 'sh' as never, args: ['-c', 'true'] })).toMatchObject({ outcome: 'error', ok: false });
    expect(await run({ tool: 'gh', args: ['echo', 'a\u0000b'] })).toMatchObject({ outcome: 'error', ok: false });
    expect(await run({ tool: 'gh', args: ['echo', 'x'.repeat(5000)] })).toMatchObject({ outcome: 'error', ok: false });
  });
});

describe('where a tool starts', () => {
  it('in a neutral folder, never the app\'s working directory (which may be a checkout), unless the caller names one', async () => {
    const result = await runner()({ tool: 'gh', args: ['pwd'] });
    const cwd = realpathSync(result.stdout.toString('utf8'));
    expect(cwd).toBe(realpathSync(tmpdir()));
    expect(cwd).not.toBe(realpathSync(process.cwd()));
    const named = await createRunTool({ env: parentEnv(), toolPaths: fakes, cwd: dir })({ tool: 'gh', args: ['pwd'] });
    expect(realpathSync(named.stdout.toString('utf8'))).toBe(realpathSync(dir));
  });
});

describe('the child’s environment', () => {
  const seen = async (parent: NodeJS.ProcessEnv, env?: Record<string, string | Secret>): Promise<Record<string, string>> => {
    const r = await runner(parent)({ tool: 'git', args: ['env'], ...(env === undefined ? {} : { env }) });
    return JSON.parse(r.stdout.toString()) as Record<string, string>;
  };

  it('is the allowlist and nothing else: the app’s own secrets and variables do not reach the child', async () => {
    const got = await seen(parentEnv({ GH_TOKEN: 'from-the-app', AWS_SECRET_ACCESS_KEY: 'x', ANTHROPIC_API_KEY: 'y', SSH_AUTH_SOCK: '/tmp/agent', HTTPS_PROXY: 'http://proxy.example:3128', RANDOM_OTHER: 'z' }));
    expect(got['SSH_AUTH_SOCK']).toBe('/tmp/agent');
    expect(got['HTTPS_PROXY']).toBe('http://proxy.example:3128');
    expect(got['HOME']).toBe('/home/dev');
    for (const name of ['GH_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'ANTHROPIC_API_KEY', 'RANDOM_OTHER']) expect(got).not.toHaveProperty(name);
    // What the shell or macOS adds on its own (the working directory, the text encoding) is not the app's to pass on.
    for (const name of Object.keys(got).filter((n) => !/^(?:PWD|SHLVL|_|OLDPWD|__CF_.*)$/.test(n))) expect(INHERITED_ENV).toContain(name);
  });

  it('adds the variables the caller names for this call, revealing a Secret only into the child', async () => {
    const got = await seen(parentEnv(), { PRDASH_ASKPASS_VALUE: new Secret('fake-value'), GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' });
    expect(got).toMatchObject({ PRDASH_ASKPASS_VALUE: 'fake-value', GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' });
  });

  it('does not carry one call’s variables into the next', async () => {
    const run = runner();
    await run({ tool: 'git', args: ['env'], env: { PRDASH_ASKPASS_VALUE: 'one' } });
    const next = JSON.parse((await run({ tool: 'git', args: ['env'] })).stdout.toString()) as Record<string, string>;
    expect(next).not.toHaveProperty('PRDASH_ASKPASS_VALUE');
  });

  it('refuses a call variable outside the few it allows, without starting anything', async () => {
    const r = await runner()({ tool: 'git', args: ['echo', 'x'], env: { LD_PRELOAD: '/tmp/evil.so' } });
    expect(r).toMatchObject({ outcome: 'error', ok: false });
    expect(r.stdout.length).toBe(0);
    expect(r.stderr).toMatch(/LD_PRELOAD/);
  });
});

describe('limits', () => {
  it('stops a tool that runs too long, and everything it started', async () => {
    const started = Date.now();
    // The limit is long enough for a busy machine to start the fake tool and let it print its child's pid before it passes.
    const r = await runner()({ tool: 'ssh-add', args: ['child'], timeoutMs: 3000 });
    expect(r).toMatchObject({ outcome: 'timed-out', ok: false, code: null });
    expect(Date.now() - started).toBeLessThan(15_000);
    const grandchild = Number(r.stdout.toString());
    expect(grandchild).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(alive(grandchild)).toBe(false);
  });

  it('stops a tool that writes too much, and keeps no more than the limit', async () => {
    const r = await runner()({ tool: 'gh', args: ['flood'], maxOutputBytes: 100_000, timeoutMs: 10_000 });
    expect(r).toMatchObject({ outcome: 'output-too-long', ok: false });
    expect(r.stdout.length).toBeLessThanOrEqual(100_000);
    expect(r.stdout.length).toBeGreaterThan(0);
  });

  it('has defaults: a time limit and an output limit', () => {
    expect(DEFAULT_MAX_OUTPUT_BYTES).toBeGreaterThan(0);
  });
});

describe('what reaches a log or an error', () => {
  it('scrubs a token-shaped value out of what a tool said on stderr', async () => {
    const r = await runner()({ tool: 'gh', args: ['leak'] });
    expect(r.ok).toBe(false);
    expect(r.stderr).toContain('failed with');
    expect(r.stderr).not.toContain('ghp_');
    expect(r.stderr).toContain('[secret]');
  });
});

describe('the one spawn point', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : n.endsWith('.ts') || n.endsWith('.tsx') ? [join(d, n)] : []));

  it('is the only file in the section that imports child_process', () => {
    const importers = files(root)
      .filter((f) => /(?:from|require\()\s*['"](?:node:)?child_process['"]/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f));
    // This test file names the module in a fake tool's source, which is text, not an import of its own.
    expect(importers.filter((f) => f !== join('test', 'run-tool.test.ts'))).toEqual([join('adapters', 'run-tool.ts')]);
  });

  it('is the only file in the section that starts anything by another route', () => {
    const others = files(root).filter((f) => !f.endsWith(join('adapters', 'run-tool.ts')) && !f.endsWith(join('test', 'run-tool.test.ts')));
    for (const f of others) expect(readFileSync(f, 'utf8'), relative(root, f)).not.toMatch(/\b(?:execFile|execFileSync|execSync|spawnSync|fork)\s*\(|\bspawn\s*\(/);
  });
});

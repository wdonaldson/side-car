import { REDACTED, Secret } from '@prdash/core';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AZURE_DEVOPS_RESOURCE, readCliToken } from '../adapters/cli-login.js';
import { createRunTool, type ToolName } from '../adapters/run-tool.js';
import { CredentialUnavailable } from '../domain/errors.js';

// F12 T008 (AC-F12-1.1): the token a signed-in `gh` or `az` holds, read through the one spawn point. The tools are fakes that
// write what the real ones write, so no test needs a login. Tokens are obviously fake.

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-cli-login-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const NAME = 'Contoso gh login';
/** A fake tool: a Node script whose body decides what it says; it can see its own arguments as `args`. */
function runner(tool: ToolName, body: string) {
  const path = join(dir, `${tool}-${Math.random().toString(36).slice(2)}`);
  writeFileSync(path, `#!/usr/bin/env node\nconst args = process.argv.slice(2);\n${body}\n`);
  chmodSync(path, 0o755);
  return createRunTool({ env: { PATH: process.env['PATH'] ?? '', HOME: '/home/dev' }, toolPaths: { [tool]: path } });
}
const failure = async (p: Promise<unknown>): Promise<CredentialUnavailable> => {
  const e = await p.then(() => undefined, (x: unknown) => x);
  expect(e).toBeInstanceOf(CredentialUnavailable);
  return e as CredentialUnavailable;
};

describe('gh', () => {
  const signedIn = `if (args.join(' ') === 'auth token') process.stdout.write('fake-gh-token\\n'); else if (args[0] === 'auth' && args[1] === 'token' && args[2] === '--hostname') process.stdout.write('fake-ghes-token-for-' + args[3] + '\\n'); else { process.stderr.write('unexpected'); process.exit(2); }`;

  it('reads the token with `gh auth token`, into a Secret', async () => {
    const t = await readCliToken({ tool: 'gh' }, NAME, runner('gh', signedIn));
    expect(t.secret).toBeInstanceOf(Secret);
    expect(t.secret.reveal()).toBe('fake-gh-token');
    expect(String(t.secret)).toBe(REDACTED);
    expect(t.expiresAt).toBeUndefined();
  });

  it('asks about the host when the locator names one', async () => {
    const t = await readCliToken({ tool: 'gh', host: 'ghe.contoso.example' }, NAME, runner('gh', signedIn));
    expect(t.secret.reveal()).toBe('fake-ghes-token-for-ghe.contoso.example');
  });

  it('says which command to run when it is not signed in, and never runs a login', async () => {
    const calls = join(dir, 'gh-calls');
    const notSignedIn = `require('node:fs').appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n'); process.stderr.write('You are not logged into any GitHub hosts. To log in, run: gh auth login'); process.exit(1);`;
    const run = runner('gh', notSignedIn);
    const e = await failure(readCliToken({ tool: 'gh' }, NAME, run));
    expect(e.reason).toBe('cli-not-logged-in');
    expect(e.hint).toBe('Run "gh auth login" in a terminal.');
    expect(e.message).toBe('The credential "Contoso gh login" is unavailable: the command-line tool is not signed in. Run "gh auth login" in a terminal.');
    const hosted = await failure(readCliToken({ tool: 'gh', host: 'ghe.contoso.example' }, NAME, run));
    expect(hosted.hint).toBe('Run "gh auth login --hostname ghe.contoso.example" in a terminal.');
    const seen = (await import('node:fs')).readFileSync(calls, 'utf8').trim().split('\n');
    expect(seen).toEqual(['auth token', 'auth token --hostname ghe.contoso.example']);
  });

  it('treats an empty answer as not signed in', async () => {
    const e = await failure(readCliToken({ tool: 'gh' }, NAME, runner('gh', 'process.stdout.write("\\n  \\n")')));
    expect(e.reason).toBe('cli-not-logged-in');
  });

  it('says the tool is not installed, and that it took too long', async () => {
    const missing = createRunTool({ env: { PATH: '' }, toolPaths: { gh: join(dir, 'no-such-gh') } });
    expect((await failure(readCliToken({ tool: 'gh' }, NAME, missing))).reason).toBe('tool-missing');
  });

  it('refuses a host that is not a plain host name, before running anything', async () => {
    let started = false;
    const run = (): never => {
      started = true;
      throw new Error('should not run');
    };
    for (const host of ['-evil', 'a b', 'x;y', '']) await failure(readCliToken({ tool: 'gh', host }, NAME, run as never));
    expect(started).toBe(false);
  });

  it('puts nothing a tool said into the error', async () => {
    const leak = `process.stderr.write('token ' + 'ghp_' + 'a'.repeat(36)); process.stdout.write('ghp_' + 'b'.repeat(36)); process.exit(1);`;
    const e = await failure(readCliToken({ tool: 'gh' }, NAME, runner('gh', leak)));
    expect(`${e.message} ${e.hint ?? ''}`).not.toContain('ghp_');
  });
});

describe('az', () => {
  const az = (output: string) =>
    runner('az', `if (args[0] === 'account' && args[1] === 'get-access-token' && args[args.indexOf('--resource') + 1] === ${JSON.stringify(AZURE_DEVOPS_RESOURCE)} && args.includes('-o') ) process.stdout.write(${JSON.stringify(output)}); else { process.stderr.write('unexpected ' + args.join(' ')); process.exit(2); }`);

  it('reads an access token for the Azure DevOps resource, and when it expires', async () => {
    const t = await readCliToken({ tool: 'az' }, 'Fabrikam az login', az('fake-az-token\n1900000000\n'));
    expect(t.secret.reveal()).toBe('fake-az-token');
    expect(t.expiresAt).toBe(1_900_000_000_000);
  });

  it('reads the token and the expiry when they come tab-separated on one line', async () => {
    const t = await readCliToken({ tool: 'az' }, 'x', az('fake-az-token\t1900000000\n'));
    expect([t.secret.reveal(), t.expiresAt]).toEqual(['fake-az-token', 1_900_000_000_000]);
  });

  it('gives no expiry when an older tool says `None`', async () => {
    const t = await readCliToken({ tool: 'az' }, 'x', az('fake-az-token\nNone\n'));
    expect(t.secret.reveal()).toBe('fake-az-token');
    expect(t.expiresAt).toBeUndefined();
  });

  it('says to run `az login` when it is not signed in', async () => {
    const e = await failure(readCliToken({ tool: 'az' }, 'Fabrikam az login', runner('az', "process.stderr.write('Please run az login to setup account.'); process.exit(1);")));
    expect(e).toMatchObject({ reason: 'cli-not-logged-in', hint: 'Run "az login" in a terminal.' });
    expect(e.message).toContain('Run "az login" in a terminal.');
  });

  it('treats an answer with no token as not signed in', async () => {
    expect((await failure(readCliToken({ tool: 'az' }, 'x', az('')))).reason).toBe('cli-not-logged-in');
  });
});

import { REDACTED, Secret } from '@prdash/core';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ASKPASS_FILE, ASKPASS_SCRIPT, installAskpass } from '../adapters/askpass/askpass.js';
import { agentState, apiTokenAccess, hasCredentialsInUrl, keyNeedsPassphrase, sshAgentAccess, sshKeyAccess } from '../adapters/git-access.js';
import { createRunTool } from '../adapters/run-tool.js';

// F12 T009 (AC-F12-1.1): what each way of giving git a credential puts in the call's environment and arguments. Nothing here
// starts git; T010 proves the same builders against a real one. Every value is obviously fake.

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-git-access-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('an ssh key file', () => {
  it('uses only that key, asks no questions, and says nothing about prompts or helpers', () => {
    expect(sshKeyAccess('/home/dev/.ssh/contoso')).toEqual({
      env: { GIT_SSH_COMMAND: "ssh -i '/home/dev/.ssh/contoso' -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new", GIT_TERMINAL_PROMPT: '0' },
      args: [],
    });
  });

  it('quotes a path so it stays one word whatever it holds', () => {
    const cmd = sshKeyAccess("/home/dev/it's a key; rm -rf ~").env['GIT_SSH_COMMAND'];
    expect(cmd).toContain(`-i '/home/dev/it'\\''s a key; rm -rf ~' -o IdentitiesOnly=yes`);
  });
});

describe('the ssh-agent', () => {
  it('offers whatever the agent holds, asks no questions, and takes the socket from the app’s environment, not from here', () => {
    const a = sshAgentAccess();
    expect(a.env).toEqual({ GIT_SSH_COMMAND: 'ssh -o IdentitiesOnly=no -o BatchMode=yes -o StrictHostKeyChecking=accept-new', GIT_TERMINAL_PROMPT: '0' });
    expect(a.env).not.toHaveProperty('SSH_AUTH_SOCK');
    expect(a.args).toEqual([]);
  });

  const ssh = (body: string) => {
    const path = join(dir, `ssh-add-${Math.random().toString(36).slice(2)}`);
    writeFileSync(path, `#!/usr/bin/env node\n${body}\n`);
    chmodSync(path, 0o755);
    return createRunTool({ env: { PATH: process.env['PATH'] ?? '' }, toolPaths: { 'ssh-add': path } });
  };

  it('says whether the agent holds a key, holds none, cannot be reached, or the tool is missing', async () => {
    expect(await agentState(ssh("process.stdout.write('256 SHA256:fake riley@contoso.example (ED25519)\\n');"))).toBe('keys');
    expect(await agentState(ssh("process.stdout.write('The agent has no identities.\\n'); process.exit(1);"))).toBe('no-keys');
    expect(await agentState(ssh("process.stderr.write('Could not open a connection to your authentication agent.'); process.exit(2);"))).toBe('no-agent');
    expect(await agentState(createRunTool({ env: { PATH: '' }, toolPaths: { 'ssh-add': join(dir, 'nope') } }))).toBe('tool-missing');
  });
});

describe('HTTPS with the API credential', () => {
  const token = new Secret('fake-api-token');

  it('answers git through the helper from the call’s environment, with no helper of the user’s own', () => {
    const a = apiTokenAccess(token, 'github', '/data/askpass.sh');
    expect(a.args).toEqual(['-c', 'credential.helper=']);
    expect(a.env).toEqual({ GIT_ASKPASS: '/data/askpass.sh', PRDASH_ASKPASS_USERNAME: 'x-access-token', PRDASH_ASKPASS_VALUE: token, GIT_TERMINAL_PROMPT: '0' });
    expect(apiTokenAccess(token, 'ado', '/data/askpass.sh').env['PRDASH_ASKPASS_USERNAME']).toBe('prdash');
  });

  it('keeps the token only in the environment value, as a Secret: not in an argument, and not in anything printed', () => {
    const a = apiTokenAccess(token, 'github', '/data/askpass.sh');
    expect(a.args.join(' ')).not.toContain('fake-api-token');
    expect(a.env['PRDASH_ASKPASS_VALUE']).toBeInstanceOf(Secret);
    expect(JSON.stringify(a)).not.toContain('fake-api-token');
    expect(JSON.stringify(a)).toContain(REDACTED);
    expect(String(a.env['PRDASH_ASKPASS_VALUE'])).toBe(REDACTED);
  });

  it('refuses to take a remote that already carries a user name or password', () => {
    expect(hasCredentialsInUrl('https://github.com/contoso/api.git')).toBe(false);
    expect(hasCredentialsInUrl('https://dev.azure.com/contoso/Payments/_git/ledger')).toBe(false);
    expect(hasCredentialsInUrl('https://x-access-token@github.com/contoso/api.git')).toBe(true);
    expect(hasCredentialsInUrl('https://user:pw@github.com/contoso/api.git')).toBe(true);
    expect(hasCredentialsInUrl('git@github.com:contoso/api.git')).toBe(false);
  });
});

describe('the askpass helper', () => {
  it('is written owner-only, once, and rewritten if it was changed', async () => {
    const where = join(dir, 'helper');
    const path = await installAskpass(where);
    expect(path).toBe(join(where, ASKPASS_FILE));
    expect(statSync(path).mode & 0o777).toBe(0o700);
    writeFileSync(path, '#!/bin/sh\necho tampered\n', { mode: 0o700 });
    await installAskpass(where);
    expect(readFileSync(path, 'utf8')).toBe(ASKPASS_SCRIPT);
  });

  it('prints the user name for a username prompt and the value for any other, from the environment of the call', async () => {
    const path = await installAskpass(join(dir, 'helper2'));
    // The helper runs as git would run it: a program, the prompt as its one argument, the call's variables. `run-tool` is the only starter.
    const run = createRunTool({ env: { PATH: process.env['PATH'] ?? '' }, toolPaths: { git: path } });
    const ask = async (prompt: string): Promise<string> => (await run({ tool: 'git', args: [prompt], env: { PRDASH_ASKPASS_USERNAME: 'x-access-token', PRDASH_ASKPASS_VALUE: new Secret('fake-api-token') } })).stdout.toString();
    expect(await ask("Username for 'https://github.com': ")).toBe('x-access-token\n');
    expect(await ask("Password for 'https://x-access-token@github.com': ")).toBe('fake-api-token\n');
  });

  it('does nothing with the environment but print the two values', () => {
    expect(ASKPASS_SCRIPT).not.toMatch(/\b(?:curl|wget|eval|exec|>>?\s*\/|tee)\b/);
    expect(ASKPASS_SCRIPT.match(/PRDASH_[A-Z_]+/g)?.sort()).toEqual(['PRDASH_ASKPASS_USERNAME', 'PRDASH_ASKPASS_VALUE']);
  });
});

describe('does a key file need a passphrase?', () => {
  const b64 = (cipher: string): string => {
    const magic = Buffer.from('openssh-key-v1\u0000', 'latin1');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(cipher.length);
    return Buffer.concat([magic, len, Buffer.from(cipher, 'latin1'), Buffer.alloc(40)]).toString('base64');
  };
  const key = (name: string, content: string): string => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };
  const BEGIN = '-----BEGIN';
  const END = '-----END';

  it('reads the cipher an OpenSSH key names: none is open, anything else is protected', async () => {
    expect(await keyNeedsPassphrase(key('open', `${BEGIN} OPENSSH PRIVATE KEY-----\n${b64('none')}\n${END} OPENSSH PRIVATE KEY-----\n`))).toBe(false);
    expect(await keyNeedsPassphrase(key('locked', `${BEGIN} OPENSSH PRIVATE KEY-----\n${b64('aes256-ctr')}\n${END} OPENSSH PRIVATE KEY-----\n`))).toBe(true);
  });

  it('reads the headers of older PEM keys', async () => {
    expect(await keyNeedsPassphrase(key('pem-locked', `${BEGIN} RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\nAAAA\n${END} RSA PRIVATE KEY-----\n`))).toBe(true);
    expect(await keyNeedsPassphrase(key('pkcs8-locked', `${BEGIN} ENCRYPTED PRIVATE KEY-----\nAAAA\n${END} ENCRYPTED PRIVATE KEY-----\n`))).toBe(true);
    expect(await keyNeedsPassphrase(key('pem-open', `${BEGIN} RSA PRIVATE KEY-----\nAAAA\n${END} RSA PRIVATE KEY-----\n`))).toBe(false);
  });

  it('says no for a file that is not a key and for one that is missing, leaving those to the probe', async () => {
    expect(await keyNeedsPassphrase(key('text', 'just some text\n'))).toBe(false);
    expect(await keyNeedsPassphrase(join(dir, 'no-such-key'))).toBe(false);
  });
});

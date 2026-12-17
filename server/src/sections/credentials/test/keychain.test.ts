import { REDACTED } from '@prdash/core';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeKeychain, createKeychain, keychainCreateCommand } from '../adapters/keychain.js';
import { createRunTool, type ToolName } from '../adapters/run-tool.js';
import { CredentialUnavailable } from '../domain/errors.js';

// F12 T007 (AC-F12-1.1, AC-F12-1.2): a token in the OS keychain, read through `security` or `secret-tool`. The tools are fakes
// that keep a log of what they were asked, so no test touches a real keychain. Tokens are obviously fake.

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-keychain-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const NAME = 'Contoso keychain item';
function runner(tool: ToolName, body: string) {
  const path = join(dir, `${tool}-${Math.random().toString(36).slice(2)}`);
  const log = `${path}.log`;
  writeFileSync(path, `#!/usr/bin/env node\nconst args = process.argv.slice(2);\nrequire('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');\n${body}\n`);
  chmodSync(path, 0o755);
  return {
    run: createRunTool({ env: { PATH: process.env['PATH'] ?? '', HOME: '/home/dev' }, toolPaths: { [tool]: path } }),
    calls: (): string[][] => {
      try {
        return readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as string[]);
      } catch {
        return [];
      }
    },
  };
}
const failure = async (p: Promise<unknown>): Promise<CredentialUnavailable> => {
  const e = await p.then(() => undefined, (x: unknown) => x);
  expect(e).toBeInstanceOf(CredentialUnavailable);
  return e as CredentialUnavailable;
};

describe('macOS: security', () => {
  const found = "process.stdout.write('fake-keychain-token\\n');";

  it('asks for the item by service and account, and returns the password as a Secret', async () => {
    const { run, calls } = runner('security', found);
    const secret = await createKeychain({ platform: 'darwin', run }).read({ service: 'prdash-contoso', account: 'priya' }, NAME);
    expect(secret.reveal()).toBe('fake-keychain-token');
    expect(String(secret)).toBe(REDACTED);
    expect(calls()).toEqual([['find-generic-password', '-s', 'prdash-contoso', '-a', 'priya', '-w']]);
  });

  it('leaves the account out when the locator has none', async () => {
    const { run, calls } = runner('security', found);
    await createKeychain({ platform: 'darwin', run }).read({ service: 'prdash-contoso' }, NAME);
    expect(calls()).toEqual([['find-generic-password', '-s', 'prdash-contoso', '-w']]);
  });

  it('reads the item again at every call', async () => {
    const { run, calls } = runner('security', found);
    const keychain = createKeychain({ platform: 'darwin', run });
    await keychain.read({ service: 's' }, NAME);
    await keychain.read({ service: 's' }, NAME);
    expect(calls()).toHaveLength(2);
  });

  it('says the item is missing when security says so (exit 44), and denied for any other refusal', async () => {
    const missing = runner('security', "process.stderr.write('The specified item could not be found in the keychain.'); process.exit(44);");
    expect((await failure(createKeychain({ platform: 'darwin', run: missing.run }).read({ service: 's' }, NAME))).reason).toBe('item-missing');
    const denied = runner('security', "process.stderr.write('User interaction is not allowed.'); process.exit(36);");
    expect((await failure(createKeychain({ platform: 'darwin', run: denied.run }).read({ service: 's' }, NAME))).reason).toBe('keychain-denied');
  });

  it('never puts what the tool said into the error', async () => {
    const leak = runner('security', "process.stderr.write('ghp_' + 'a'.repeat(36)); process.exit(1);");
    const e = await failure(createKeychain({ platform: 'darwin', run: leak.run }).read({ service: 's' }, NAME));
    expect(e.message).not.toContain('ghp_');
  });
});

describe('Linux: secret-tool', () => {
  it('looks the item up by service and account', async () => {
    const { run, calls } = runner('secret-tool', "process.stdout.write('fake-keychain-token');");
    const secret = await createKeychain({ platform: 'linux', run }).read({ service: 'prdash-contoso', account: 'priya' }, NAME);
    expect(secret.reveal()).toBe('fake-keychain-token');
    expect(calls()).toEqual([['lookup', 'service', 'prdash-contoso', 'account', 'priya']]);
  });

  it('looks up by service alone when the locator has no account', async () => {
    const { run, calls } = runner('secret-tool', "process.stdout.write('fake-keychain-token');");
    await createKeychain({ platform: 'linux', run }).read({ service: 'prdash-contoso' }, NAME);
    expect(calls()).toEqual([['lookup', 'service', 'prdash-contoso']]);
  });

  it('says the item is missing when it finds nothing (exit 1, no output), and denied for another failure', async () => {
    const none = runner('secret-tool', 'process.exit(1);');
    expect((await failure(createKeychain({ platform: 'linux', run: none.run }).read({ service: 's' }, NAME))).reason).toBe('item-missing');
    const locked = runner('secret-tool', "process.stderr.write('Cannot autolaunch D-Bus'); process.exit(2);");
    expect((await failure(createKeychain({ platform: 'linux', run: locked.run }).read({ service: 's' }, NAME))).reason).toBe('keychain-denied');
  });

  it('says which tool is missing when it is not installed', async () => {
    const run = createRunTool({ env: { PATH: '' }, toolPaths: { 'secret-tool': join(dir, 'no-such-tool') } });
    const e = await failure(createKeychain({ platform: 'linux', run }).read({ service: 's' }, NAME));
    expect(e.reason).toBe('tool-missing');
    expect(e.hint).toContain('secret-tool');
    const mac = createRunTool({ env: { PATH: '' }, toolPaths: { security: join(dir, 'no-such-tool') } });
    expect((await failure(createKeychain({ platform: 'darwin', run: mac }).read({ service: 's' }, NAME))).hint).toContain('security');
  });

  it('has no keychain to offer on another system, and starts nothing', async () => {
    const { run, calls } = runner('secret-tool', "process.stdout.write('x');");
    const e = await failure(createKeychain({ platform: 'win32', run }).read({ service: 's' }, NAME));
    expect(e.reason).toBe('tool-missing');
    expect(calls()).toEqual([]);
  });
});

describe('the fake keychain', () => {
  const items = [{ item: { service: 'prdash-contoso', account: 'priya' }, value: 'fake-token-a' }, { item: { service: 'prdash-fabrikam' }, value: 'fake-token-b' }];

  it('answers from what it holds and records which item was asked for', async () => {
    const fake = createFakeKeychain(items);
    expect((await fake.read({ service: 'prdash-contoso', account: 'priya' }, NAME)).reveal()).toBe('fake-token-a');
    expect((await fake.read({ service: 'prdash-contoso' }, NAME)).reveal()).toBe('fake-token-a');
    expect((await failure(fake.read({ service: 'prdash-contoso', account: 'someone-else' }, NAME))).reason).toBe('item-missing');
    expect((await failure(fake.read({ service: 'nothing' }, NAME))).reason).toBe('item-missing');
    expect(fake.asked).toEqual([{ service: 'prdash-contoso', account: 'priya' }, { service: 'prdash-contoso' }, { service: 'prdash-contoso', account: 'someone-else' }, { service: 'nothing' }]);
  });

  it('can refuse everything, as a locked keychain does', async () => {
    expect((await failure(createFakeKeychain(items, { denied: true }).read({ service: 'prdash-contoso' }, NAME))).reason).toBe('keychain-denied');
  });
});

describe('the text for creating an item', () => {
  it('is a command the user runs themselves, with no place for the token', () => {
    expect(keychainCreateCommand('darwin', { service: 'prdash-contoso', account: 'priya' })).toBe("security add-generic-password -s 'prdash-contoso' -a 'priya' -w");
    expect(keychainCreateCommand('darwin', { service: 'prdash-contoso' })).toBe("security add-generic-password -s 'prdash-contoso' -a \"$USER\" -w");
    expect(keychainCreateCommand('linux', { service: 'prdash-contoso', account: 'priya' })).toBe("secret-tool store --label='prdash-contoso' service 'prdash-contoso' account 'priya'");
    expect(keychainCreateCommand('linux', { service: 'prdash-contoso' })).toBe("secret-tool store --label='prdash-contoso' service 'prdash-contoso'");
  });

  it('quotes a name so it cannot become more than one argument or a second command', () => {
    expect(keychainCreateCommand('linux', { service: "it's; rm -rf ~", account: '$(x)' })).toBe(`secret-tool store --label='it'\\''s; rm -rf ~' service 'it'\\''s; rm -rf ~' account '$(x)'`);
  });
});

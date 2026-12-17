import { REDACTED } from '@prdash/core';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeKeychain } from '../adapters/keychain.js';
import { createMemoryCredentialStore } from '../adapters/memory-credential-store.js';
import { createRunTool } from '../adapters/run-tool.js';
import { CredentialError, createCredentialsService, type CreateCredentialInput, type CredentialsService } from '../app/service.js';
import { CredentialUnavailable } from '../domain/errors.js';
import type { CredentialStore } from '../domain/store.js';

// F12 T012 (AC-F12-1.2, AC-F12-1.1): the credentials service over the in-memory store. A token-shaped value is built at run
// time so no file holds one, and every secret in a file or a keychain is obviously fake.

const SRC = 'src-contoso-github';
const ghToken = `ghp_${'a'.repeat(36)}`;

let dir = '';
let tokenFile = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-cred-service-'));
  tokenFile = join(dir, 'contoso.token');
  writeFileSync(tokenFile, 'fake-file-token\n', { mode: 0o600 });
  const gh = join(dir, 'gh');
  writeFileSync(gh, `#!/usr/bin/env node\nprocess.stdout.write('fake-gh-token\\n');\n`);
  chmodSync(gh, 0o755);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function setup(options: { store?: CredentialStore } = {}): { service: CredentialsService; store: CredentialStore; logs: string[] } {
  const store = options.store ?? createMemoryCredentialStore();
  const logs: string[] = [];
  let n = 0;
  const line = (...a: unknown[]): void => void logs.push(JSON.stringify(a));
  const log = { trace: line, debug: line, info: line, warn: line, error: line, fatal: line, child: () => log };
  const service = createCredentialsService({
    store, ownerId: 'OWNER', home: '/home/dev', now: () => 1_700_000_000_000, ulid: () => `01TESTTESTTESTTESTTESTTE${String(++n).padStart(2, '0')}`,
    keychain: createFakeKeychain([{ item: { service: 'contoso-token' }, value: 'fake-keychain-token' }]),
    run: createRunTool({ env: { PATH: process.env['PATH'] ?? '' }, toolPaths: { gh: join(dir, 'gh') } }),
    askpassPath: () => Promise.resolve('/data/askpass/askpass.sh'),
    log,
  });
  return { service, store, logs };
}

const api = (over: Partial<CreateCredentialInput> = {}): CreateCredentialInput => ({ name: 'Contoso token file', scopeRef: SRC, purpose: 'api', kind: 'file', locator: tokenFile, ...over });
const refused = async (p: Promise<unknown>): Promise<CredentialError> => {
  const e = await p.then(() => undefined, (x: unknown) => x);
  expect(e).toBeInstanceOf(CredentialError);
  return e as CredentialError;
};

describe('adding a credential', () => {
  it('stores the reference as given, with the defaults, and returns it', async () => {
    const { service, store } = setup();
    const made = await service.create(api());
    expect(made.credential).toMatchObject({ ownerId: 'OWNER', name: 'Contoso token file', scopeRef: SRC, purpose: 'api', kind: 'file', locator: tokenFile, holder: 'personal', expiresAt: null, createdAt: 1_700_000_000_000 });
    expect(await store.get(made.credential.id)).toEqual(made.credential);
    expect((await service.list()).map((c) => c.credential.id)).toEqual([made.credential.id]);
  });

  it('expands ~/ once, to the home it was given, and stores the whole path', async () => {
    const { service } = setup();
    expect((await service.create(api({ locator: '~/tokens/contoso' }))).credential.locator).toBe('/home/dev/tokens/contoso');
  });

  it('refuses a token typed into the locator, whatever the kind, without repeating it', async () => {
    for (const kind of ['file', 'keychain', 'cli-login', 'ssh-key'] as const) {
      const { service, store } = setup();
      const e = await refused(service.create(api({ kind, locator: ghToken })));
      expect(e.code).toBe('looks-like-secret');
      expect(e.message).toBe('That looks like a secret. Name where it is kept instead.');
      expect(JSON.stringify([e.message, e.name])).not.toContain('ghp_');
      expect(await store.list('OWNER')).toEqual([]);
    }
  });

  it('refuses a private key block and a too-long locator the same way', async () => {
    const { service } = setup();
    expect((await refused(service.create(api({ locator: `-----BEGIN ${'OPENSSH'} PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----` })))).code).toBe('looks-like-secret');
    expect((await refused(service.create(api({ locator: `/${'a'.repeat(1100)}` })))).code).toBe('looks-like-secret');
  });

  it('refuses a token in any other field too: the name, the scope', async () => {
    const { service, store } = setup();
    expect((await refused(service.create(api({ name: ghToken })))).code).toBe('looks-like-secret');
    expect((await refused(service.create(api({ scopeRef: ghToken })))).code).toBe('looks-like-secret');
    expect(await store.list('OWNER')).toEqual([]);
  });

  it('writes nothing of a refused value to the log', async () => {
    const { service, logs } = setup();
    await refused(service.create(api({ locator: ghToken })));
    await service.create(api());
    expect(logs.join('\n')).not.toContain('ghp_');
    expect(logs.join('\n')).not.toContain(tokenFile);
    expect(logs.join('\n')).toContain('credential.created');
  });

  it('checks the shape of each field, in words that help', async () => {
    const { service } = setup();
    expect((await refused(service.create(api({ name: '  ' })))).code).toBe('invalid');
    expect((await refused(service.create(api({ scopeRef: '' })))).code).toBe('invalid');
    expect((await refused(service.create(api({ locator: 'relative/path' })))).message).toMatch(/whole path/);
    expect((await refused(service.create(api({ kind: 'nonsense' as never })))).code).toBe('invalid');
    expect((await refused(service.create(api({ holder: 'nobody' as never })))).code).toBe('invalid');
  });

  it('refuses a kind for the wrong purpose, and the GitHub App, which is not in this version', async () => {
    const { service } = setup();
    expect((await refused(service.create(api({ kind: 'ssh-key', locator: '/home/dev/.ssh/id' })))).code).toBe('wrong-purpose');
    expect((await refused(service.create(api({ purpose: 'git', kind: 'file' })))).code).toBe('wrong-purpose');
    const e = await refused(service.create(api({ kind: 'github-app', locator: '{}' })));
    expect(e.code).toBe('not-available');
  });

  it('allows one credential per scope and purpose', async () => {
    const { service } = setup();
    await service.create(api());
    expect((await refused(service.create(api({ name: 'Another' })))).code).toBe('duplicate');
    await service.create(api({ scopeRef: `${SRC}/contoso` }));
  });

  it('needs an API credential of the same scope for the HTTPS git method', async () => {
    const { service } = setup();
    const other = await service.create(api({ scopeRef: 'elsewhere' }));
    const git = (locator: string): CreateCredentialInput => ({ name: 'Contoso git', scopeRef: SRC, purpose: 'git', kind: 'api-token', locator });
    expect((await refused(service.create(git(other.credential.id)))).code).toBe('bad-reference');
    expect((await refused(service.create(git('01ABCDEFGHJKMNPQRSTVWXYZ99')))).code).toBe('bad-reference');
    const here = await service.create(api());
    expect((await service.create(git(here.credential.id))).credential.locator).toBe(here.credential.id);
  });
});

describe('removing a credential', () => {
  it('removes it with its status, and the git credential that borrowed its token', async () => {
    const { service, store } = setup();
    const a = await service.create(api());
    await service.recordStatus(a.credential.id, { lastResult: 'ok' });
    const g = await service.create({ name: 'git', scopeRef: SRC, purpose: 'git', kind: 'api-token', locator: a.credential.id });
    await service.remove(a.credential.id);
    expect(await store.get(a.credential.id)).toBeUndefined();
    expect(await store.status(a.credential.id)).toBeUndefined();
    expect(await store.get(g.credential.id)).toBeUndefined();
  });

  it('says there is no such credential for an unknown one, and for one that is not this owner’s', async () => {
    const { service, store } = setup();
    expect((await refused(service.remove('01ABCDEFGHJKMNPQRSTVWXYZ99'))).code).toBe('not-found');
    await store.put({ id: 'THEIRS', ownerId: 'someone-else', name: 'x', scopeRef: SRC, purpose: 'api', kind: 'file', locator: '/x', holder: 'personal', expiresAt: null, createdAt: 1, updatedAt: 1 });
    expect((await refused(service.remove('THEIRS'))).code).toBe('not-found');
    expect(await service.list()).toEqual([]);
  });

  it('refuses a token given as an id, without repeating it', async () => {
    const { service } = setup();
    const e = await refused(service.remove(ghToken));
    expect(e.code).toBe('looks-like-secret');
    expect(e.message).not.toContain('ghp_');
  });
});

describe('status', () => {
  it('is undefined before any test, then what was recorded, with later patches merged in', async () => {
    const { service } = setup();
    const { credential } = await service.create(api());
    expect(await service.status(credential.id)).toBeUndefined();
    await service.recordStatus(credential.id, { identityLogin: 'priya', lastTestAt: 5, lastResult: 'ok', scopes: ['repo', 'read:org'] });
    const after = await service.recordStatus(credential.id, { gitResult: 'not-run', expiresAt: 9 });
    expect(after).toMatchObject({ credentialRefId: credential.id, identityLogin: 'priya', lastResult: 'ok', scopes: ['repo', 'read:org'], gitResult: 'not-run', expiresAt: 9, permsWarning: null });
    expect(await service.status(credential.id)).toEqual(after);
    expect((await service.list())[0]?.status).toEqual(after);
  });

  it('is refused for a reference that does not exist', async () => {
    const { service } = setup();
    expect((await refused(service.recordStatus('01ABCDEFGHJKMNPQRSTVWXYZ99', { lastResult: 'ok' }))).code).toBe('not-found');
  });

  it('refuses a result detail that holds a secret, and stores nothing', async () => {
    const { service } = setup();
    const { credential } = await service.create(api());
    await expect(service.recordStatus(credential.id, { lastResultDetail: ghToken })).rejects.toThrow();
    expect(await service.status(credential.id)).toBeUndefined();
  });
});

describe('the token source of an API credential', () => {
  it('reads a token file now, at each call, so a replaced file is used by the next call', async () => {
    const { service } = setup();
    const file = join(dir, 'rotating.token');
    writeFileSync(file, 'fake-first-token\n');
    const { credential } = await service.create(api({ scopeRef: 'rotating', locator: file }));
    const source = await service.tokenSource(credential.id);
    expect((await source.getToken()).reveal()).toBe('fake-first-token');
    writeFileSync(file, 'fake-second-token\n');
    expect((await source.getToken()).reveal()).toBe('fake-second-token');
  });

  it('reads a keychain item and a command-line login', async () => {
    const { service } = setup();
    const k = await service.create(api({ scopeRef: 'k', kind: 'keychain', locator: 'contoso-token' }));
    expect((await (await service.tokenSource(k.credential.id)).getToken()).reveal()).toBe('fake-keychain-token');
    const c = await service.create(api({ scopeRef: 'c', kind: 'cli-login', locator: 'gh' }));
    expect((await (await service.tokenSource(c.credential.id)).getToken()).reveal()).toBe('fake-gh-token');
  });

  it('says why when the token cannot be read, by the credential’s name and with no path or value', async () => {
    const { service } = setup();
    const { credential } = await service.create(api({ locator: join(dir, 'not-there.token') }));
    const e = await (await service.tokenSource(credential.id)).getToken().then(() => undefined, (x: unknown) => x);
    expect(e).toBeInstanceOf(CredentialUnavailable);
    expect((e as CredentialUnavailable).reason).toBe('missing');
    expect((e as Error).message).toBe('The credential "Contoso token file" is unavailable: the file is missing.');
  });

  it('is never a Secret that prints: what it gives out is a reveal() and nothing else a log could pick up', async () => {
    const { service } = setup();
    const { credential } = await service.create(api());
    const t = await (await service.tokenSource(credential.id)).getToken();
    expect(Object.keys(t)).toEqual(['reveal']);
    expect(JSON.stringify(t)).not.toContain('fake-file-token');
    expect(REDACTED).toBeTruthy();
  });

  it('is refused for a git credential and for one that does not exist', async () => {
    const { service } = setup();
    const g = await service.create({ name: 'agent', scopeRef: SRC, purpose: 'git', kind: 'ssh-agent', locator: '' });
    expect((await refused(service.tokenSource(g.credential.id))).code).toBe('wrong-purpose');
    expect((await refused(service.tokenSource('01ABCDEFGHJKMNPQRSTVWXYZ99'))).code).toBe('not-found');
  });
});

describe('git access', () => {
  it('gives an ssh key file as the key, with its path for the passphrase check', async () => {
    const { service } = setup();
    const { credential } = await service.create({ name: 'key', scopeRef: SRC, purpose: 'git', kind: 'ssh-key', locator: '/home/dev/.ssh/contoso' });
    const g = await service.gitAccess(credential.id, 'github');
    expect(g.keyPath).toBe('/home/dev/.ssh/contoso');
    expect(g.access.env['GIT_SSH_COMMAND']).toContain("-i '/home/dev/.ssh/contoso'");
  });

  it('gives the agent, with no key', async () => {
    const { service } = setup();
    const { credential } = await service.create({ name: 'agent', scopeRef: SRC, purpose: 'git', kind: 'ssh-agent', locator: '' });
    const g = await service.gitAccess(credential.id, 'ado');
    expect(g.keyPath).toBeUndefined();
    expect(g.access.env['GIT_SSH_COMMAND']).toContain('IdentitiesOnly=no');
  });

  it('gives HTTPS the API credential’s token through the helper, with the platform’s user name, and in no argument', async () => {
    const { service } = setup();
    const a = await service.create(api());
    const g = await service.create({ name: 'https', scopeRef: SRC, purpose: 'git', kind: 'api-token', locator: a.credential.id });
    const gh = await service.gitAccess(g.credential.id, 'github');
    expect(gh.access.env['GIT_ASKPASS']).toBe('/data/askpass/askpass.sh');
    expect(gh.access.env['PRDASH_ASKPASS_USERNAME']).toBe('x-access-token');
    expect(String(gh.access.env['PRDASH_ASKPASS_VALUE'])).toBe(REDACTED);
    expect((gh.access.env['PRDASH_ASKPASS_VALUE'] as { reveal(): string }).reveal()).toBe('fake-file-token');
    expect(gh.access.args.join(' ')).not.toContain('fake-file-token');
    expect((await service.gitAccess(g.credential.id, 'ado')).access.env['PRDASH_ASKPASS_USERNAME']).toBe('prdash');
  });

  it('says the token is unavailable when the API credential it borrows cannot be read', async () => {
    const { service } = setup();
    const a = await service.create(api({ locator: join(dir, 'gone.token') }));
    const g = await service.create({ name: 'https', scopeRef: SRC, purpose: 'git', kind: 'api-token', locator: a.credential.id });
    await expect(service.gitAccess(g.credential.id, 'github')).rejects.toBeInstanceOf(CredentialUnavailable);
  });

  it('is refused for an API credential', async () => {
    const { service } = setup();
    const a = await service.create(api());
    expect((await refused(service.gitAccess(a.credential.id, 'github'))).code).toBe('wrong-purpose');
  });
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JobWaitError } from '../../storage/index.js';
import { createFakeKeychain } from '../adapters/keychain.js';
import { createMemoryCredentialStore } from '../adapters/memory-credential-store.js';
import { createRunTool } from '../adapters/run-tool.js';
import { createCredentialsService, type CredentialsService } from '../app/service.js';
import { createSourceCredentials } from '../app/source-credentials.js';
import { credentialWait } from '../app/wait.js';
import { CredentialUnavailable } from '../domain/errors.js';

// F12 T013 (AC-F12-1.1): what sync asks of credentials. The token source for a source is the one set up for it, or the one the
// user picked in the add flow, and it reads the secret at each call. An unreadable credential becomes a wait, not a failure.

const SRC = 'gh:github.com';
let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-source-cred-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function setup(): { service: CredentialsService; file: (name: string, token: string) => string } {
  let n = 0;
  const service = createCredentialsService({
    store: createMemoryCredentialStore(), ownerId: 'OWNER', now: () => 1, ulid: () => `01TESTTESTTESTTESTTESTTE${String(++n).padStart(2, '0')}`,
    keychain: createFakeKeychain([]), run: createRunTool({ env: { PATH: process.env['PATH'] ?? '' } }), askpassPath: () => Promise.resolve('/data/askpass.sh'),
  });
  return { service, file: (name, token) => (writeFileSync(join(dir, name), `${token}\n`), join(dir, name)) };
}
const api = (scopeRef: string, locator: string, name = `Credential for ${scopeRef}`) => ({ name, scopeRef, purpose: 'api' as const, kind: 'file' as const, locator });

describe('the token source for a source', () => {
  it('is the credential set up for the source, read now: a replaced file is used by the next call', async () => {
    const { service, file } = setup();
    const path = file('contoso.token', 'fake-token-one');
    await service.create(api(SRC, path));
    const source = createSourceCredentials(service);
    const tokens = await source.tokenSource({ sourceId: SRC });
    expect((await tokens?.getToken())?.reveal()).toBe('fake-token-one');
    file('contoso.token', 'fake-token-two');
    expect((await tokens?.getToken())?.reveal()).toBe('fake-token-two');
  });

  it('is undefined when none is set up for it, and another source’s credential is not used', async () => {
    const { service, file } = setup();
    await service.create(api('ado:dev.azure.com/contoso', file('ado.token', 'fake-ado-token')));
    const source = createSourceCredentials(service);
    expect(await source.tokenSource({ sourceId: SRC })).toBeUndefined();
  });

  it('does not borrow the host’s credential for a source on a path below it', async () => {
    const { service, file } = setup();
    await service.create(api('ado:dev.azure.com', file('host.token', 'fake-host-token')));
    expect(await createSourceCredentials(service).tokenSource({ sourceId: 'ado:dev.azure.com/contoso' })).toBeUndefined();
  });

  it('accepts the credential the user picked in the add flow when it is the one scoped to this source', async () => {
    const { service, file } = setup();
    const own = await service.create(api(SRC, file('own.token', 'fake-own-token')));
    const source = createSourceCredentials(service);
    expect((await (await source.tokenSource({ sourceId: SRC }, own.credential.id))?.getToken())?.reveal()).toBe('fake-own-token');
    expect((await (await source.tokenSource({ sourceId: SRC }))?.getToken())?.reveal()).toBe('fake-own-token');
  });

  it('refuses a picked credential scoped elsewhere, so a token set up for one host is never sent to another', async () => {
    const { service, file } = setup();
    const elsewhere = await service.create(api('ado:dev.azure.com/contoso', file('elsewhere.token', 'fake-elsewhere-token')));
    const source = createSourceCredentials(service);
    expect(await source.tokenSource({ sourceId: SRC }, elsewhere.credential.id)).toBeUndefined();
    // Even when the source has a credential of its own, a different one named by the add is not substituted for it.
    await service.create(api(SRC, file('own.token', 'fake-own-token')));
    expect(await source.tokenSource({ sourceId: SRC }, elsewhere.credential.id)).toBeUndefined();
  });

  it('is undefined for a reference that does not exist or is for git, so the add says no credential and not a fault', async () => {
    const { service } = setup();
    const git = await service.create({ name: 'agent', scopeRef: SRC, purpose: 'git', kind: 'ssh-agent', locator: '' });
    const source = createSourceCredentials(service);
    expect(await source.tokenSource({ sourceId: SRC }, '01ABCDEFGHJKMNPQRSTVWXYZ99')).toBeUndefined();
    expect(await source.tokenSource({ sourceId: SRC }, git.credential.id)).toBeUndefined();
    expect(await source.tokenSource({ sourceId: SRC })).toBeUndefined();
  });

  it('sees a credential removed since the last poll', async () => {
    const { service, file } = setup();
    const made = await service.create(api(SRC, file('gone.token', 'fake-token')));
    const source = createSourceCredentials(service);
    expect(await source.tokenSource({ sourceId: SRC })).toBeDefined();
    await service.remove(made.credential.id);
    expect(await source.tokenSource({ sourceId: SRC })).toBeUndefined();
  });
});

describe('an unreadable credential waits', () => {
  it('becomes a credential wait carrying the credential’s name and the reason, and nothing from the file', async () => {
    const { service } = setup();
    await service.create(api(SRC, join(dir, 'missing.token'), 'Contoso token file'));
    const tokens = await createSourceCredentials(service).tokenSource({ sourceId: SRC });
    const error = await tokens?.getToken().then(() => undefined, (e: unknown) => e);
    const wait = credentialWait(error);
    expect(wait).toBeInstanceOf(JobWaitError);
    expect(wait?.reason).toBe('credential');
    expect(wait?.message).toBe('The credential "Contoso token file" is unavailable: the file is missing.');
    expect(wait?.message).not.toContain(dir);
  });

  it('leaves every other error alone', () => {
    expect(credentialWait(new Error('boom'))).toBeUndefined();
    expect(credentialWait(undefined)).toBeUndefined();
    expect(credentialWait(new CredentialUnavailable('empty', 'x'))?.reason).toBe('credential');
  });
});

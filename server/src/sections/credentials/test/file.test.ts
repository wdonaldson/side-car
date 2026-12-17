import { REDACTED, Secret } from '@prdash/core';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_TOKEN_FILE_BYTES, readTokenFile } from '../adapters/file.js';
import { CredentialUnavailable, isCredentialUnavailable } from '../domain/errors.js';

// F12 T006 (AC-F12-1.1): a token kept in a file is read at each call. The values here are obviously fake.

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-file-kind-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string, content: string | Buffer): string => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};
const NAME = 'Contoso token file';
const failure = async (path: string): Promise<CredentialUnavailable> => {
  const e = await readTokenFile(path, NAME).then(() => undefined, (x: unknown) => x);
  expect(isCredentialUnavailable(e)).toBe(true);
  return e as CredentialUnavailable;
};

describe('reading a token file', () => {
  it('returns the token as a Secret, trimmed, from the first non-empty line', async () => {
    const secret = await readTokenFile(file('plain', '  fake-token-one \n'), NAME);
    expect(secret).toBeInstanceOf(Secret);
    expect(secret.reveal()).toBe('fake-token-one');
    expect((await readTokenFile(file('crlf', '\r\n\r\nfake-token-two\r\nignored\r\n'), NAME)).reveal()).toBe('fake-token-two');
    expect((await readTokenFile(file('bare', 'fake-token-three'), NAME)).reveal()).toBe('fake-token-three');
  });

  it('prints as [secret] however it is written out', async () => {
    const secret = await readTokenFile(file('print', 'fake-token-four\n'), NAME);
    expect(String(secret)).toBe(REDACTED);
    expect(JSON.stringify({ secret })).toBe(`{"secret":"${REDACTED}"}`);
    expect(`${secret}`).toBe(REDACTED);
  });

  it('follows a symbolic link, as a user who keeps the token elsewhere would expect', async () => {
    const real = file('real', 'fake-token-five\n');
    const link = join(dir, 'link');
    symlinkSync(real, link);
    expect((await readTokenFile(link, NAME)).reveal()).toBe('fake-token-five');
  });

  it('reads the file again at every call, so a replaced file is used by the next one', async () => {
    const path = file('rotating', 'fake-token-old\n');
    expect((await readTokenFile(path, NAME)).reveal()).toBe('fake-token-old');
    writeFileSync(path, 'fake-token-new\n');
    expect((await readTokenFile(path, NAME)).reveal()).toBe('fake-token-new');
    rmSync(path);
    expect((await failure(path)).reason).toBe('missing');
    writeFileSync(path, 'fake-token-back\n');
    expect((await readTokenFile(path, NAME)).reveal()).toBe('fake-token-back');
  });
});

describe('a file that cannot give a token', () => {
  it('is missing, and the error says so without naming the path', async () => {
    const path = join(dir, 'no-such-file');
    const e = await failure(path);
    expect(e.reason).toBe('missing');
    expect(e.credentialName).toBe(NAME);
    expect(e.message).toBe('The credential "Contoso token file" is unavailable: the file is missing.');
    expect(e.message).not.toContain(dir);
  });

  it('is empty, or holds only blank lines', async () => {
    expect((await failure(file('empty', ''))).reason).toBe('empty');
    expect((await failure(file('blank', ' \n\t\r\n  \n'))).reason).toBe('empty');
  });

  it('is a folder', async () => {
    const path = join(dir, 'a-folder');
    mkdirSync(path);
    expect((await failure(path)).reason).toBe('unreadable');
  });

  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')('cannot be opened by this user', async () => {
    const path = file('locked', 'fake-token-six\n');
    chmodSync(path, 0o000);
    try {
      const e = await failure(path);
      expect(e.reason).toBe('unreadable');
      expect(e.message).not.toContain('fake-token-six');
    } finally {
      chmodSync(path, 0o600);
    }
  });

  it('is far larger than a token, and is not read whole', async () => {
    const e = await failure(file('huge', Buffer.alloc(MAX_TOKEN_FILE_BYTES + 1, 'a')));
    expect(e.reason).toBe('unreadable');
    expect((await readTokenFile(file('limit', `${'a'.repeat(MAX_TOKEN_FILE_BYTES - 1)}\n`), NAME)).reveal()).toHaveLength(MAX_TOKEN_FILE_BYTES - 1);
  });

  it('never puts what the file held into the error', async () => {
    const e = await failure(file('only-spaces', '   '));
    expect(JSON.stringify({ message: e.message, reason: e.reason, name: e.credentialName })).not.toContain('fake-token');
  });
});

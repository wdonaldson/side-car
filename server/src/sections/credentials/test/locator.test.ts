import { describe, expect, it } from 'vitest';
import { LOOKS_LIKE_SECRET, MAX_LOCATOR_LENGTH, looksLikeSecret, parseLocator } from '../domain/locator.js';
import { CREDENTIAL_KINDS, type CredentialKindId } from '../domain/kinds.js';

// F12 T002 (AC-F12-1.2): a locator names where a secret is kept. Whatever kind it is for, a token-shaped value, a key block or
// anything over 1,024 characters is refused, and the refusal never holds a part of what was given. Every value below is built
// at run time from fake pieces, so the repo holds no token-shaped text.

const HOME = '/home/dev';
const parse = (kind: CredentialKindId, input: string) => parseLocator(kind, input, { home: HOME });

/** Token-shaped strings, one per pattern the logger scrubs, each made of obviously fake characters. */
const TOKENS: Record<string, string> = {
  'a classic GitHub token': `ghp_${'a'.repeat(36)}`,
  'an OAuth GitHub token': `gho_${'b'.repeat(36)}`,
  'a fine-grained GitHub token': `github_pat_${'C'.repeat(40)}`,
  'an Anthropic key': `sk-ant-${'d'.repeat(30)}`,
  'an Azure DevOps token of 52 characters': 'a'.repeat(52),
  'an Azure DevOps token of 84 characters': 'Ab1'.repeat(28),
  'a JWT': `eyJ${'a'.repeat(10)}.${'b'.repeat(10)}.${'c'.repeat(10)}`,
  'an Authorization value': `Bearer ${'x'.repeat(24)}`,
  'a private key block': `-----BEGIN OPENSSH PRIVATE KEY-----\n${'x'.repeat(40)}\n-----END OPENSSH PRIVATE KEY-----`,
  'a private key block with no end': '-----BEGIN RSA PRIVATE KEY-----',
};

describe('a locator is never a secret', () => {
  const cases = CREDENTIAL_KINDS.flatMap((kind) => Object.entries(TOKENS).map(([what, value]) => ({ kind, what, value })));

  it.each(cases)('refuses $what for the $kind kind, in fixed words that hold none of it', ({ kind, value }) => {
    const r = parse(kind, value);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('looks-like-secret');
    expect(r.error.message).toBe(LOOKS_LIKE_SECRET);
    expect(JSON.stringify(r.error)).not.toContain(value.slice(0, 12));
  });

  it('refuses a token inside a path or a JSON locator, not only a bare one', () => {
    const t = TOKENS['a classic GitHub token'] ?? '';
    expect(parse('file', `/home/dev/${t}`)).toMatchObject({ ok: false, error: { code: 'looks-like-secret' } });
    expect(parse('github-app', JSON.stringify({ appId: '1', installationId: '2', keyPath: `/k/${t}` }))).toMatchObject({ ok: false, error: { code: 'looks-like-secret' } });
    expect(parse('keychain', `item|${t}`)).toMatchObject({ ok: false, error: { code: 'looks-like-secret' } });
  });

  it('refuses a locator over 1,024 characters, with no part of it in the answer', () => {
    const long = `/home/dev/${'q'.repeat(MAX_LOCATOR_LENGTH)}`;
    for (const kind of CREDENTIAL_KINDS) {
      const r = parse(kind, long);
      expect(r).toMatchObject({ ok: false, error: { code: 'too-long' } });
      expect(JSON.stringify(r)).not.toContain('qqqq');
    }
    expect(parse('file', `/${'q'.repeat(MAX_LOCATOR_LENGTH - 1)}`).ok).toBe(true);
  });

  it('tells a secret from an ordinary name', () => {
    for (const ok of ['/home/dev/.config/gh/pat.txt', 'prdash-contoso', 'gh github.example.com', 'ghp', 'github_pat', 'Bearer']) expect(looksLikeSecret(ok), ok).toBe(false);
    for (const value of Object.values(TOKENS)) expect(looksLikeSecret(value)).toBe(true);
  });

  it('gives the same answer twice for the same text (no pattern keeps state between calls)', () => {
    const t = TOKENS['a classic GitHub token'] ?? '';
    expect([looksLikeSecret(t), looksLikeSecret(t), looksLikeSecret(t)]).toEqual([true, true, true]);
  });
});

describe('file and ssh-key', () => {
  it.each(['file', 'ssh-key'] as const)('takes an absolute path for %s and expands ~/ once, with the home given', (kind) => {
    expect(parse(kind, '/home/dev/.tokens/contoso')).toMatchObject({ ok: true, value: { kind, path: '/home/dev/.tokens/contoso', locator: '/home/dev/.tokens/contoso' } });
    expect(parse(kind, '~/.tokens/contoso')).toMatchObject({ ok: true, value: { path: '/home/dev/.tokens/contoso', locator: '/home/dev/.tokens/contoso' } });
    expect(parse(kind, '  /a//b/./c  ')).toMatchObject({ ok: true, value: { path: '/a/b/c' } });
  });

  it('refuses what is not a whole path to a file', () => {
    for (const bad of ['relative/path', '~user/x', '/a/../etc/passwd', '/', '~', 'C:\\keys\\pat.txt']) {
      expect(parse('file', bad), bad).toMatchObject({ ok: false, error: { code: 'bad-form' } });
    }
    expect(parse('file', '')).toMatchObject({ ok: false, error: { code: 'empty' } });
    expect(parse('file', '/a/b\nc')).toMatchObject({ ok: false, error: { code: 'bad-form' } });
    expect(parseLocator('file', '~/x')).toMatchObject({ ok: false, error: { code: 'bad-form' } });
  });
});

describe('keychain', () => {
  it('takes an item name, and an account after "|"', () => {
    expect(parse('keychain', 'prdash-contoso')).toMatchObject({ ok: true, value: { service: 'prdash-contoso', locator: 'prdash-contoso' } });
    expect(parse('keychain', ' prdash-contoso | priya ')).toMatchObject({ ok: true, value: { service: 'prdash-contoso', account: 'priya', locator: 'prdash-contoso|priya' } });
  });

  it('refuses an empty name, a name that starts with "-" and an over-long one', () => {
    for (const bad of ['', '-s evil', 'a|-w', 'a|', `${'n'.repeat(201)}`]) expect(parse('keychain', bad).ok, bad).toBe(false);
  });
});

describe('cli-login', () => {
  it('takes gh or az with an optional host, and lower-cases the host', () => {
    expect(parse('cli-login', 'gh')).toMatchObject({ ok: true, value: { tool: 'gh', locator: 'gh' } });
    expect(parse('cli-login', 'az')).toMatchObject({ ok: true, value: { tool: 'az' } });
    expect(parse('cli-login', 'gh  GitHub.Example.com')).toMatchObject({ ok: true, value: { tool: 'gh', host: 'github.example.com', locator: 'gh github.example.com' } });
  });

  it('refuses any other tool and any host that is not a plain host name', () => {
    for (const bad of ['', 'git', 'gh -h', 'gh host; rm -rf', 'gh -evil.example.com', 'gh a b', 'gh http://x.example.com']) expect(parse('cli-login', bad).ok, bad).toBe(false);
  });
});

describe('ssh-agent and api-token', () => {
  it('takes no locator for the agent', () => {
    expect(parse('ssh-agent', '')).toMatchObject({ ok: true, value: { kind: 'ssh-agent', locator: '' } });
    expect(parse('ssh-agent', '/tmp/agent.sock')).toMatchObject({ ok: false, error: { code: 'bad-form' } });
  });

  it('takes the id of another reference for api-token', () => {
    const id = '01J9Z8X7Q4W3E2R1T0Y6U5I4O3'.replace(/[IOUL]/g, '0');
    expect(parse('api-token', id)).toMatchObject({ ok: true, value: { referenceId: id } });
    expect(parse('api-token', 'not-an-id')).toMatchObject({ ok: false, error: { code: 'bad-form' } });
    expect(parse('api-token', '')).toMatchObject({ ok: false, error: { code: 'empty' } });
  });
});

describe('github-app', () => {
  const app = (over: Record<string, unknown> = {}): string => JSON.stringify({ appId: '12345', installationId: '67890', keyPath: '~/keys/app.pem', ...over });

  it('takes the app id, the installation id and the key file, and stores them in one canonical form', () => {
    const r = parse('github-app', app());
    expect(r).toMatchObject({ ok: true, value: { appId: '12345', installationId: '67890', keyPath: '/home/dev/keys/app.pem' } });
    if (r.ok) expect(JSON.parse(r.value.locator)).toEqual({ appId: '12345', installationId: '67890', keyPath: '/home/dev/keys/app.pem' });
  });

  it('refuses text that is not that form, ids that are not numbers and a key path that is not a path', () => {
    for (const bad of ['', 'not json', '[]', '{}', app({ appId: 'abc' }), app({ installationId: '' }), app({ keyPath: 'keys/app.pem' }), app({ keyPath: 7 })]) {
      expect(parse('github-app', bad).ok, bad).toBe(false);
    }
  });
});

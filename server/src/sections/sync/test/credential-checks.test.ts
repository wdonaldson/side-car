import { describe, expect, it } from 'vitest';
import { expiryCheck, identityFailed, resultOf, scopesCheck } from '../domain/credential-checks.js';

// F12 T016 (AC-F12-2.1): the words of each check and the one result they add up to. A fixed clock; no platform text anywhere.

const NOW = Date.UTC(2026, 2, 2, 10);

describe('scopes', () => {
  it('fails a GitHub token that cannot read repositories, naming what it may do and what to do', () => {
    expect(scopesCheck('github', ['read:org'])).toEqual({ id: 'scopes', ok: false, phrase: 'It may only do: read:org.', action: 'Create a token with the "repo" scope (and "read:org"), then Test again.' });
    expect(scopesCheck('github', [])).toMatchObject({ ok: false, phrase: 'It may only do: nothing.' });
  });
  it('accepts repo or public_repo, and a token that does not list its scopes', () => {
    expect(scopesCheck('github', ['repo', 'read:org']).ok).toBe(true);
    expect(scopesCheck('github', ['public_repo']).ok).toBe(true);
    expect(scopesCheck('github', undefined)).toMatchObject({ ok: true, phrase: 'The platform does not list what this token may do.' });
    expect(scopesCheck('ado', ['vso.code'])).toMatchObject({ ok: true, phrase: 'It may do: vso.code.' });
  });
});

describe('expiry', () => {
  it('says when it expires, that it already has, or that nothing is known', () => {
    expect(expiryCheck(Date.UTC(2026, 3, 1), NOW)).toEqual({ id: 'expiry', ok: true, phrase: 'It expires on 2026-04-01.' });
    expect(expiryCheck(NOW, NOW)).toMatchObject({ ok: false, phrase: 'It expired on 2026-03-02.' });
    expect(expiryCheck(undefined, NOW)).toEqual({ id: 'expiry', ok: true, phrase: 'No expiry date is known.' });
  });
});

describe('the result', () => {
  it('is the sign-in failure when there is one, else the first failed check in the order shown', () => {
    const bad = (id: 'scopes' | 'expiry' | 'git') => ({ id, ok: false, phrase: 'x' });
    expect(resultOf([], 'sso-required')).toBe('sso-required');
    expect(resultOf([bad('scopes'), bad('expiry')], undefined)).toBe('no-access');
    expect(resultOf([{ id: 'identity', ok: true, phrase: 'x' }, bad('expiry')], undefined)).toBe('rejected');
    expect(resultOf([bad('git')], undefined)).toBe('git-failed');
    expect(resultOf([{ id: 'identity', ok: true, phrase: 'x' }], undefined)).toBe('ok');
  });
  it('words each sign-in failure with an action', () => {
    for (const r of ['rejected', 'sso-required', 'no-access', 'unreachable'] as const) expect(identityFailed(r).action).toMatch(/Test again\.$/);
    expect(identityFailed('unavailable', 'The credential "X" is unavailable: the file is missing.', 'Run "gh auth login" in a terminal.')).toMatchObject({ phrase: 'The credential "X" is unavailable: the file is missing.', action: 'Run "gh auth login" in a terminal.' });
  });
});

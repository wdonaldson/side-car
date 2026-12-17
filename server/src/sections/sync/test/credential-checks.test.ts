import { describe, expect, it } from 'vitest';
import { accessCheck, expiryCheck, identityFailed, identityInconclusive, gitSkipped, identityRateLimited, resultOf, safeName, scopesCheck, ssoOrgOf } from '../domain/credential-checks.js';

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

describe('answers that say nothing about the credential', () => {
  it('a rate limit says so, with the time to try again when the platform gave one', () => {
    expect(identityRateLimited(Date.UTC(2026, 2, 2, 10, 5))).toEqual({ id: 'identity', ok: false, phrase: 'The platform is limiting requests, so this could not be tested. It allows more at 10:05 UTC.', action: 'Wait, then Test again.' });
    expect(identityRateLimited(undefined).phrase).toBe('The platform is limiting requests, so this could not be tested.');
  });
  it('an answer that settles nothing is inconclusive, not a failure of the credential', () => {
    expect(identityInconclusive()).toMatchObject({ ok: false, phrase: 'The platform did not answer the sign-in check, so this could not be tested.' });
    expect(resultOf([identityInconclusive()], 'inconclusive')).toBe('inconclusive');
    expect(resultOf([identityRateLimited(undefined)], 'rate-limited')).toBe('rate-limited');
  });
});

describe('git, when it could not be tried', () => {
  it('is marked skipped: not a pass and not a failure', () => {
    expect(gitSkipped('No repository has been found to read with git yet.')).toEqual({ id: 'git', ok: true, phrase: 'No repository has been found to read with git yet.', skipped: true });
  });
});

describe('the four failure words (AC-F12-2.1)', () => {
  it('each says what is wrong and what to do, in the server\'s own words', () => {
    expect(identityFailed('rejected')).toEqual({ id: 'identity', ok: false, phrase: 'The platform rejected this credential.', action: 'Renew the token, update where it is kept, then Test again.' });
    expect(identityFailed('no-access')).toMatchObject({ phrase: 'This credential is not allowed to read here.' });
    expect(identityFailed('unreachable')).toMatchObject({ phrase: 'The platform could not be reached.', action: 'Check the network and the address, then Test again.' });
    expect(identityFailed('sso-required')).toMatchObject({ phrase: 'The organisation requires single sign-on for this token.' });
  });
  it('names the organisation single sign-on is needed for, when the platform\'s address says which', () => {
    expect(ssoOrgOf('x needs single sign-on. Authorize this token for the organisation at http://localhost:1/orgs/contoso/sso?authorization_request=a, then sync again.')).toBe('contoso');
    expect(ssoOrgOf('needs single sign-on.')).toBeUndefined();
    expect(identityFailed('sso-required', undefined, undefined, 'contoso')).toMatchObject({ phrase: 'The organisation contoso requires single sign-on for this token.', action: 'Authorise the token for contoso in your account settings, then Test again.' });
  });
});

describe('access', () => {
  it('is silent when everything discovery found could be read', () => {
    expect(accessCheck([{ name: 'contoso', access: 'ok' }])).toBeUndefined();
    expect(accessCheck([])).toBeUndefined();
  });
  it('names the organisations that need single sign-on, said before what is unreadable, and caps the list', () => {
    expect(accessCheck([{ name: 'acme', access: 'no-access' }, { name: 'contoso', access: 'sso-required' }])).toEqual({ result: 'sso-required', check: { id: 'access', ok: false, phrase: 'The organisation contoso requires single sign-on for this token.', action: 'Authorise the token for contoso in your account settings, then Test again.' } });
    const many = accessCheck(['a', 'b', 'c', 'd', 'e'].map((name) => ({ name, access: 'sso-required' as const })));
    expect(many?.check.phrase).toBe('The organisations a, b, c and 2 more require single sign-on for this token.');
  });
  it('names the repositories or organisations the credential cannot read', () => {
    expect(accessCheck([{ name: 'contoso/legacy-api', access: 'no-access' }])).toEqual({ result: 'no-access', check: { id: 'access', ok: false, phrase: 'This credential cannot read contoso/legacy-api.', action: 'Ask for access to it, or exclude it from this source, then Test again.' } });
    expect(accessCheck([{ name: 'a/x', access: 'no-access' }, { name: 'a/y', access: 'no-access' }])?.check.action).toBe('Ask for access to them, or exclude them from this source, then Test again.');
  });
  it('keeps a platform-supplied name to plain characters', () => {
    expect(safeName('contoso\n<script>')).toBe('contososcript');
    expect(safeName('x'.repeat(200))).toHaveLength(80);
  });
});

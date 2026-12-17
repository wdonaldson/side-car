// The named checks of Testing a credential (F12 T016, plan D6): what each one says, in words the user can act on. Every phrase is
// written here; none is text from a platform, a file or a tool, so a Test never shows (or records) anything a credential or a reply
// could have put in it.

import type { CredentialResultName } from '@prdash/contracts';

export type CheckId = 'identity' | 'access' | 'scopes' | 'expiry' | 'git';

/**
 * What a Test says. The credential's own results, and two that say nothing about the credential: the platform is limiting
 * requests, or answered in a way that settles nothing. Those two are shown, never recorded as a failure of the credential.
 */
export type TestResultName = CredentialResultName | 'rate-limited' | 'inconclusive';

export interface CredentialCheck {
  id: CheckId;
  ok: boolean;
  /** What was found, in one short sentence. */
  phrase: string;
  /** What to do about it; present when the check failed. */
  action?: string;
  /** The check was not run (nothing to run it on). It is neither a pass nor a failure, and is shown as "not tested". */
  skipped?: true;
}

const ok = (id: CheckId, phrase: string): CredentialCheck => ({ id, ok: true, phrase });
const failed = (id: CheckId, phrase: string, action: string): CredentialCheck => ({ id, ok: false, phrase, action });

export const identityOk = (login: string): CredentialCheck => ok('identity', `Signed in as ${login}.`);

/** Why the credential could not sign in, by what the platform or the section said. `detail` is the credentials section's own fixed sentence. */
export function identityFailed(result: Exclude<CredentialResultName, 'ok' | 'git-failed'>, detail?: string, hint?: string, org?: string): CredentialCheck {
  switch (result) {
    case 'rejected': return failed('identity', 'The platform rejected this credential.', 'Renew the token, update where it is kept, then Test again.');
    case 'sso-required': return org === undefined || safeName(org) === ''
      ? failed('identity', 'The organisation requires single sign-on for this token.', 'Authorise the token for the organisation in your account settings, then Test again.')
      : failed('identity', `The organisation ${safeName(org)} requires single sign-on for this token.`, `Authorise the token for ${safeName(org)} in your account settings, then Test again.`);
    case 'no-access': return failed('identity', 'This credential is not allowed to read here.', 'Check what the token is allowed to see, then Test again.');
    case 'unreachable': return failed('identity', 'The platform could not be reached.', 'Check the network and the address, then Test again.');
    case 'unavailable': return failed('identity', detail ?? 'The credential could not be read.', hint ?? 'Fix where it is kept, then Test again.');
  }
}

/** The organisation a platform's single sign-on address names (`/orgs/<org>/sso`), when it names one. */
export function ssoOrgOf(message: string): string | undefined {
  const org = /\/orgs\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})\/sso/.exec(message)?.[1];
  return org === undefined ? undefined : org;
}

/** A name from the platform (an organisation or repository), kept to plain characters and a sane length before it goes in a sentence. */
export const safeName = (name: string): string => name.replace(/[^\p{L}\p{N}_.\/ -]/gu, '').trim().slice(0, 80);

const MOST_NAMED = 3;
const named = (names: readonly string[]): string => {
  const shown = names.slice(0, MOST_NAMED).join(', ');
  return names.length > MOST_NAMED ? `${shown} and ${names.length - MOST_NAMED} more` : shown;
};

/** What a stored scope node says about whether the credential could read it (set by discovery); `name` is the organisation or `owner/repo`. */
export interface AccessNode { name: string; access: 'ok' | 'sso-required' | 'no-access' | 'unreachable' }

/**
 * Whether the places the source found were readable by the credential, as discovery last saw them: the organisations that need
 * single sign-on and the organisations or repositories it cannot read, each named. A single sign-on need is said first.
 */
export function accessCheck(nodes: readonly AccessNode[]): { check: CredentialCheck; result: 'sso-required' | 'no-access' } | undefined {
  const names = (kind: AccessNode['access']): string[] => nodes.filter((n) => n.access === kind).map((n) => safeName(n.name)).filter((n) => n !== '');
  const sso = names('sso-required');
  if (sso.length > 0) {
    return { result: 'sso-required', check: failed('access', `${sso.length === 1 ? `The organisation ${sso[0]} requires` : `The organisations ${named(sso)} require`} single sign-on for this token.`, `Authorise the token for ${sso.length === 1 ? sso[0] : 'them'} in your account settings, then Test again.`) };
  }
  const none = names('no-access');
  if (none.length > 0) {
    return { result: 'no-access', check: failed('access', `This credential cannot read ${named(none)}.`, `Ask for access to ${none.length === 1 ? 'it' : 'them'}, or exclude ${none.length === 1 ? 'it' : 'them'} from this source, then Test again.`) };
  }
  return undefined;
}

const clock = (at: number): string => `${new Date(at).toISOString().slice(11, 16)} UTC`;

/** The platform is limiting requests: the credential is fine, and the user is told when to try again when the platform said. */
export const identityRateLimited = (retryAt: number | undefined): CredentialCheck =>
  failed('identity', retryAt === undefined ? 'The platform is limiting requests, so this could not be tested.' : `The platform is limiting requests, so this could not be tested. It allows more at ${clock(retryAt)}.`, 'Wait, then Test again.');

/** The platform answered, but not with an answer about this credential (the address or the call is not there). */
export const identityInconclusive = (): CredentialCheck =>
  failed('identity', 'The platform did not answer the sign-in check, so this could not be tested.', 'Check the address of the source, then Test again.');

/** GitHub classic tokens name their scopes; reading a private repository needs `repo`. Other tokens do not say, and that is not a failure. */
export function scopesCheck(platform: string, scopes: readonly string[] | undefined): CredentialCheck {
  if (scopes === undefined) return ok('scopes', 'The platform does not list what this token may do.');
  if (platform === 'github' && !scopes.includes('repo') && !scopes.includes('public_repo')) {
    return failed('scopes', `It may only do: ${scopes.length === 0 ? 'nothing' : scopes.join(', ')}.`, 'Create a token with the "repo" scope (and "read:org"), then Test again.');
  }
  return ok('scopes', scopes.length === 0 ? 'It may do nothing beyond reading public data.' : `It may do: ${scopes.join(', ')}.`);
}

const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** `expiresAt` is the platform's answer, or the date the user recorded: either may be missing. */
export function expiryCheck(expiresAt: number | undefined, now: number): CredentialCheck {
  if (expiresAt === undefined) return ok('expiry', 'No expiry date is known.');
  if (expiresAt <= now) return failed('expiry', `It expired on ${day(expiresAt)}.`, 'Renew the token, update where it is kept, then Test again.');
  return ok('expiry', `It expires on ${day(expiresAt)}.`);
}

/** Git could not be tried: a reason, as a fixed phrase. Not a pass. */
export const gitSkipped = (phrase: string): CredentialCheck => ({ id: 'git', ok: true, phrase, skipped: true });
export const gitOk = (repo: string): CredentialCheck => ok('git', `Git can read ${repo}.`);
/** `detail` is the git probe's own fixed sentence. */
export const gitFailed = (repo: string, detail: string): CredentialCheck => failed('git', `Git cannot read ${repo}: ${detail}`, 'Fix the git credential, then Test again.');

/** The one result a set of checks adds up to: the first failure decides, in the order the checks are shown. */
export function resultOf(checks: readonly CredentialCheck[], identityResult: TestResultName | undefined): TestResultName {
  if (identityResult !== undefined && identityResult !== 'ok') return identityResult;
  const bad = checks.find((c) => !c.ok);
  if (bad === undefined) return 'ok';
  return bad.id === 'scopes' ? 'no-access' : bad.id === 'expiry' ? 'rejected' : 'git-failed';
}

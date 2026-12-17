// What a credential's locator may hold (F12 plan D1, ADR-0005). A locator names where a secret is kept: a path, an item
// name, a tool, an app id. It is never the secret. Every route and the form run this same check, so "no field takes a pasted
// secret" (AC-F12-1.2) is a property of the API and not only of the page.
//
// A refused value is never echoed: the problem says what is wrong in fixed words, and no field of it holds any part of the
// input. Callers must not log the input either.

import { TOKEN_PATTERNS, err, ok, type Result } from '@prdash/core';
import type { CredentialKindId } from './kinds.js';

export const MAX_LOCATOR_LENGTH = 1024;

export type LocatorProblemCode = 'empty' | 'too-long' | 'looks-like-secret' | 'bad-form';

/** Why a locator was refused, in words that can be shown as they are. Holds no part of the input. */
export interface LocatorProblem {
  readonly code: LocatorProblemCode;
  readonly message: string;
}

export const LOOKS_LIKE_SECRET = 'That looks like a secret. Name where it is kept instead.';

const problem = (code: LocatorProblemCode, message: string): Result<never, LocatorProblem> => err({ code, message });

/** A locator split into what an adapter needs, with the canonical text to store. */
export type ParsedLocator =
  | { readonly kind: 'file'; readonly locator: string; readonly path: string }
  | { readonly kind: 'ssh-key'; readonly locator: string; readonly path: string }
  | { readonly kind: 'keychain'; readonly locator: string; readonly service: string; readonly account?: string }
  | { readonly kind: 'cli-login'; readonly locator: string; readonly tool: 'gh' | 'az'; readonly host?: string }
  | { readonly kind: 'ssh-agent'; readonly locator: string }
  | { readonly kind: 'api-token'; readonly locator: string; readonly referenceId: string }
  | { readonly kind: 'github-app'; readonly locator: string; readonly appId: string; readonly installationId: string; readonly keyPath: string };

export interface LocatorOptions {
  /** What `~/` becomes, once, when the credential is created. Without it a `~/` path is refused. */
  readonly home?: string;
}

/** True when the text holds something that looks like a token, a key block or any other secret shape. */
export function looksLikeSecret(text: string): boolean {
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) return true;
  // Each pattern is global: a fresh expression keeps `lastIndex` from carrying over between calls.
  return TOKEN_PATTERNS.some(({ pattern }) => new RegExp(pattern.source, pattern.flags.replace('g', '')).test(text));
}

/** A control character (a newline, a NUL, an escape): none belongs in a locator. */
const hasControl = (text: string): boolean => [...text].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const HOST = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
const DIGITS = /^[0-9]{1,20}$/;

function absolutePath(raw: string, options: LocatorOptions): Result<string, LocatorProblem> {
  let path = raw;
  if (path.startsWith('~/')) {
    if (options.home === undefined || !options.home.startsWith('/')) return problem('bad-form', 'Give the whole path, starting with "/".');
    path = `${options.home.replace(/\/+$/, '')}${path.slice(1)}`;
  }
  if (!path.startsWith('/')) return problem('bad-form', 'Give the whole path, starting with "/" or "~/".');
  const parts = path.split('/');
  if (parts.some((p) => p === '..')) return problem('bad-form', 'A path may not contain "..".');
  const canonical = parts.filter((p) => p !== '' && p !== '.').join('/');
  return canonical === '' ? problem('bad-form', 'Name a file, not a folder.') : ok(`/${canonical}`);
}

function itemName(raw: string, what: string): Result<string, LocatorProblem> {
  const v = raw.trim();
  if (v === '' || v.length > 200) return problem('bad-form', `The ${what} must be 1 to 200 characters.`);
  // A leading "-" would read as an option to the keychain tool.
  if (v.startsWith('-')) return problem('bad-form', `The ${what} may not start with "-".`);
  return ok(v);
}

/**
 * Check one locator for one kind and return its parts, or the reason it was refused. The shape checks come after the
 * secret check, so a token pasted in any field is refused as a secret and not as a bad path.
 */
export function parseLocator(kind: CredentialKindId, input: string, options: LocatorOptions = {}): Result<ParsedLocator, LocatorProblem> {
  if (input.length > MAX_LOCATOR_LENGTH) return problem('too-long', `A locator is at most ${MAX_LOCATOR_LENGTH} characters, and a secret does not belong here. Name where it is kept instead.`);
  if (looksLikeSecret(input)) return problem('looks-like-secret', LOOKS_LIKE_SECRET);
  if (hasControl(input) && kind !== 'github-app') return problem('bad-form', 'A locator is one line of plain text.');
  const raw = input.trim();

  switch (kind) {
    case 'ssh-agent':
      return raw === '' ? ok({ kind, locator: '' }) : problem('bad-form', 'An SSH agent needs no locator.');

    case 'file':
    case 'ssh-key': {
      if (raw === '') return problem('empty', 'Name the file.');
      const path = absolutePath(raw, options);
      return path.ok ? ok({ kind, locator: path.value, path: path.value }) : path;
    }

    case 'keychain': {
      if (raw === '') return problem('empty', 'Name the keychain item.');
      const at = raw.indexOf('|');
      const service = itemName(at === -1 ? raw : raw.slice(0, at), 'item name');
      if (!service.ok) return service;
      if (at === -1) return ok({ kind, locator: service.value, service: service.value });
      const account = itemName(raw.slice(at + 1), 'account name');
      if (!account.ok) return account;
      return ok({ kind, locator: `${service.value}|${account.value}`, service: service.value, account: account.value });
    }

    case 'cli-login': {
      const m = /^(gh|az)(?: +(\S+))?$/.exec(raw);
      if (m === null) return problem(raw === '' ? 'empty' : 'bad-form', 'Name "gh" or "az", and optionally a host.');
      const tool = m[1] === 'az' ? 'az' : 'gh';
      const host = m[2];
      if (host === undefined) return ok({ kind, locator: tool, tool });
      if (!HOST.test(host)) return problem('bad-form', 'The host must be a plain host name such as github.example.com.');
      return ok({ kind, locator: `${tool} ${host.toLowerCase()}`, tool, host: host.toLowerCase() });
    }

    case 'api-token':
      if (raw === '') return problem('empty', 'Name the API credential.');
      return ULID.test(raw) ? ok({ kind, locator: raw, referenceId: raw }) : problem('bad-form', 'Name the API credential of the same scope.');

    case 'github-app': {
      if (raw === '') return problem('empty', 'Give the app id, the installation id and the key file.');
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return problem('bad-form', 'Give the app id, the installation id and the key file.');
      }
      const o = typeof json === 'object' && json !== null && !Array.isArray(json) ? (json as Record<string, unknown>) : undefined;
      const appId = o?.['appId'];
      const installationId = o?.['installationId'];
      const keyPath = o?.['keyPath'];
      if (typeof appId !== 'string' || !DIGITS.test(appId) || typeof installationId !== 'string' || !DIGITS.test(installationId) || typeof keyPath !== 'string') {
        return problem('bad-form', 'Give the app id and the installation id as numbers, and the key file.');
      }
      if (hasControl(keyPath)) return problem('bad-form', 'A path is one line of plain text.');
      const path = absolutePath(keyPath.trim(), options);
      if (!path.ok) return path;
      return ok({ kind, locator: JSON.stringify({ appId, installationId, keyPath: path.value }), appId, installationId, keyPath: path.value });
    }
  }
}

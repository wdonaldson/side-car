import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { runDir, tokenPath } from './data-dir.js';

/**
 * Opening the app without the token in a URL (ADR-0020, the residual risk in the threat model, #27).
 *
 * The service writes its launch token to `<data dir>/run/token`, owner-only, with a new value at every start. `prdash open`
 * reads that file and turns it into a launch code: a timestamp, a random nonce and an HMAC of both under the token. The code
 * proves the opener could read the file; it is not the token and cannot be turned into it. The service takes a code once,
 * within a minute of its timestamp, sets the same HttpOnly SameSite=Strict cookie as for a token, and redirects to the same
 * page without the code. So what reaches the browser's history, and the opener's command line, is dead before anyone can use it.
 */

/** The query parameter a launch code travels in. */
export const LAUNCH_PARAM = 'launch';
export const LAUNCH_TTL_MS = 60_000;
/** A code stamped slightly ahead of this clock is allowed (clocks are read at different moments); further ahead is not. */
const SKEW_MS = 5_000;

/** Writes the token owner-only, replacing any earlier one (which makes every launch code made from it useless). */
export function writeToken(dataDir: string, token: string): void {
  mkdirSync(runDir(dataDir), { recursive: true, mode: 0o700 });
  const path = tokenPath(dataDir);
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, token, { mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, path);
}

/** The token, or undefined when there is no file or it is empty. A trailing newline (an editor's) is ignored. */
export function readToken(dataDir: string): string | undefined {
  try {
    const text = readFileSync(tokenPath(dataDir), 'utf8').replace(/\r?\n$/, '');
    return text === '' ? undefined : text;
  } catch {
    return undefined;
  }
}

export function removeToken(dataDir: string): void {
  rmSync(tokenPath(dataDir), { force: true });
}

const mac = (token: string, body: string): Buffer => createHmac('sha256', token).update(`prdash-launch:${body}`).digest();

/** A launch code for `token`, stamped `now`. Safe to print and to put on a command line: it is not the token and works once. */
export function issueLaunchCode(token: string, now: number): string {
  const body = `${now.toString(36)}.${randomBytes(18).toString('base64url')}`;
  return `${body}.${mac(token, body).toString('base64url')}`;
}

export interface LaunchVerifier {
  /** True the first time a valid, unexpired code is shown; false for anything else, and for that code ever after. */
  consume(code: string): boolean;
  /** How many used codes are held (they are forgotten once they could no longer be valid anyway). */
  remembered(): number;
}

export function createLaunchVerifier(opts: { token: string; now: () => number }): LaunchVerifier {
  const used = new Map<string, number>(); // nonce -> the time after which the code is invalid anyway
  const forget = (): void => {
    for (const [nonce, until] of used) if (until < opts.now()) used.delete(nonce);
  };
  return {
    consume(code) {
      if (typeof code !== 'string') return false;
      const parts = code.split('.');
      if (parts.length !== 3) return false;
      const [stamp, nonce, given] = parts as [string, string, string];
      const issuedAt = parseInt(stamp, 36);
      if (!Number.isFinite(issuedAt) || nonce === '') return false;
      const expected = mac(opts.token, `${stamp}.${nonce}`);
      const presented = Buffer.from(given, 'base64url');
      if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return false; // only a code we made gets remembered
      const age = opts.now() - issuedAt;
      if (age > LAUNCH_TTL_MS || age < -SKEW_MS) return false;
      forget();
      if (used.has(nonce)) return false;
      used.set(nonce, issuedAt + LAUNCH_TTL_MS);
      return true;
    },
    remembered: () => used.size,
  };
}

/** `<base>/?launch=<code>`: the one URL `prdash open` hands to the browser. */
export const launchUrl = (base: string, code: string): string => `${base.replace(/\/$/, '')}/?${LAUNCH_PARAM}=${code}`;


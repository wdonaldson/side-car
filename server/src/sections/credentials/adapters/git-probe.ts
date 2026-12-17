// The git probe: can this credential read one repository over git? (F12 T010, plan D7.) It runs `git ls-remote --heads <url>`
// through `run-tool` with the access a builder in `git-access.ts` made, and answers in words the user can act on. It reads what
// git said only to classify it: nothing git or the remote wrote is passed on, so no platform text reaches the status.

import { keyNeedsPassphrase, hasCredentialsInUrl, type GitAccess } from './git-access.js';
import type { RunTool } from './run-tool.js';

export type GitProbeFailure = 'rejected' | 'unreachable' | 'timed-out' | 'host-key' | 'passphrase' | 'git-missing' | 'refused-url' | 'failed';

export type GitProbeResult = { ok: true; heads: number } | { ok: false; reason: GitProbeFailure; detail: string };

export interface GitProbeRequest {
  /** The repository's remote: an HTTPS URL with no user name or password in it, or an ssh URL. */
  url: string;
  access: GitAccess;
  /** The key file, when the access is an ssh key: a failed probe of an encrypted one says to use ssh-agent. */
  keyPath?: string;
  /** Default 20 seconds. */
  timeoutMs?: number;
}

const DETAIL: Record<GitProbeFailure, string> = {
  rejected: 'The remote did not accept this credential.',
  unreachable: 'The remote could not be reached.',
  'timed-out': 'The remote took too long to answer.',
  'host-key': 'The remote’s host key was not accepted.',
  passphrase: 'This key has a passphrase. Add it to ssh-agent with ssh-add.',
  'git-missing': 'git is not installed.',
  'refused-url': 'The remote address must not hold a user name or password.',
  failed: 'git could not read the repository.',
};
const fail = (reason: GitProbeFailure): GitProbeResult => ({ ok: false, reason, detail: DETAIL[reason] });

const REJECTED = /Authentication failed|could not read (?:Username|Password)|Permission denied|HTTP Basic: Access denied|returned error: 40[13]|invalid credentials/i;
const HOST_KEY = /Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i;
const UNREACHABLE = /Could not resolve host|Connection (?:refused|timed out|reset)|Failed to connect|Network is unreachable|No route to host|unable to access|Could not read from remote repository/i;

export async function probeGit(run: RunTool, request: GitProbeRequest): Promise<GitProbeResult> {
  if (/^https?:/i.test(request.url) && hasCredentialsInUrl(request.url)) return fail('refused-url');
  const result = await run({
    tool: 'git',
    args: [...request.access.args, 'ls-remote', '--heads', '--', request.url],
    env: request.access.env,
    timeoutMs: request.timeoutMs ?? 20_000,
    maxOutputBytes: 1024 * 1024,
  });
  if (result.ok) return { ok: true, heads: result.stdout.toString('utf8').split('\n').filter((l) => l.includes('refs/heads/')).length };
  if (result.outcome === 'not-found') return fail('git-missing');
  if (result.outcome === 'timed-out') return fail('timed-out');
  const said = result.stderr;
  if (HOST_KEY.test(said)) return fail('host-key');
  if (REJECTED.test(said)) return request.keyPath !== undefined && (await keyNeedsPassphrase(request.keyPath)) ? fail('passphrase') : fail('rejected');
  return UNREACHABLE.test(said) ? fail('unreachable') : fail('failed');
}

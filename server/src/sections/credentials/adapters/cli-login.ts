// The `cli-login` kind: the token a command-line tool the user has already signed in to is holding (F12 T008, plan D3). The
// app reads it with `gh auth token` or `az account get-access-token` and never runs a login: when the tool is not signed in,
// the error says which command the user should run. The token is read at each call and held in a `Secret` for that call.

import { Secret } from '@prdash/core';
import { CredentialUnavailable } from '../domain/errors.js';
import type { RunTool, RunToolResult } from './run-tool.js';

/** The resource id Azure DevOps takes Microsoft Entra tokens for. */
export const AZURE_DEVOPS_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';

export interface CliLogin {
  tool: 'gh' | 'az';
  /** The GitHub host to ask `gh` about; none means the tool's default. Not used for `az`. */
  host?: string;
}

/** What a read gives: the token, and when the platform says it stops working (UTC ms). */
export interface CliToken {
  secret: Secret;
  expiresAt?: number;
}

const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;

function failed(result: RunToolResult, name: string, hint: string): CredentialUnavailable {
  if (result.outcome === 'not-found') return new CredentialUnavailable('tool-missing', name);
  if (result.outcome === 'timed-out' || result.outcome === 'output-too-long') return new CredentialUnavailable('timed-out', name);
  return new CredentialUnavailable('cli-not-logged-in', name, hint);
}

/** The first non-empty line of what a tool wrote, trimmed. */
const lines = (bytes: Buffer): string[] => bytes.toString('utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');

/**
 * Reads the token the tool holds now. Throws `CredentialUnavailable`: `tool-missing` when the program is not installed,
 * `timed-out` when it did not answer, and `cli-not-logged-in`, with the command to run, for anything else that went wrong or
 * an answer with no token in it. Nothing the tool said is put in the error.
 */
export async function readCliToken(login: CliLogin, name: string, run: RunTool): Promise<CliToken> {
  if (login.tool === 'gh') {
    if (login.host !== undefined && !HOST.test(login.host)) throw new CredentialUnavailable('cli-not-logged-in', name);
    const hint = login.host === undefined ? 'Run "gh auth login" in a terminal.' : `Run "gh auth login --hostname ${login.host}" in a terminal.`;
    const result = await run({ tool: 'gh', args: ['auth', 'token', ...(login.host === undefined ? [] : ['--hostname', login.host])], timeoutMs: 10_000, maxOutputBytes: 8 * 1024 });
    const token = result.ok ? lines(result.stdout)[0] : undefined;
    if (token === undefined) throw failed(result, name, hint);
    return { secret: new Secret(token) };
  }

  // `[accessToken, expires_on]` as tab-separated lines: the token, then the expiry in epoch seconds (older tools say `None`).
  const hint = 'Run "az login" in a terminal.';
  const result = await run({
    tool: 'az',
    args: ['account', 'get-access-token', '--resource', AZURE_DEVOPS_RESOURCE, '--query', '[accessToken, expires_on]', '-o', 'tsv'],
    timeoutMs: 20_000,
    maxOutputBytes: 16 * 1024,
  });
  const out = result.ok ? lines(result.stdout) : [];
  const parts = out.length === 1 ? (out[0] ?? '').split(/\s+/) : out;
  const token = parts[0];
  if (token === undefined) throw failed(result, name, hint);
  const seconds = Number(parts[1]);
  return { secret: new Secret(token), ...(Number.isFinite(seconds) && seconds > 0 ? { expiresAt: seconds * 1000 } : {}) };
}

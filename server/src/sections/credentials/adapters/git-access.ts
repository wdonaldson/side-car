// How one `git` call gets its credentials, for each way the user can give them (F12 T009, plan D7). Each builder returns the
// environment and the extra git arguments for that call: the caller (the probe, and a worktree's fetch in F09) starts git
// through `run-tool` with them. None of them reads the user's git or ssh configuration files (git is told to ignore the global and
// system files, ssh is given an empty config), writes a file with a secret in it, or puts a token in a URL or an argument, so `ps`
// and the logs cannot show one. What is kept: the proxy variables (`HTTPS_PROXY` and the rest, which `run-tool` passes through) and
// the agent socket. What is not: `http.proxy`, `url.*.insteadOf`, `http.extraHeader` and `credential.*` in the user's git config,
// and `Host`, `ProxyCommand`, `IdentityAgent` and `Include` in `~/.ssh/config` and `/etc/ssh`. That is on purpose (#607): a user
// config can redirect an authenticated request to another host or add a header to it. A host that needs a jump host is out of reach
// until a setting names it.

import type { Secret } from '@prdash/core';
import { open } from 'node:fs/promises';
import type { RunTool } from './run-tool.js';

/** What to give `run-tool` for one git call: `env` for the child, `args` before the git subcommand (`git <args> ls-remote ...`). */
export interface GitAccess {
  env: Record<string, string | Secret>;
  args: readonly string[];
}

const quote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** Where an empty file lives on this platform: git and ssh read it instead of the user's configuration. */
const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';

/**
 * Never prompt on a terminal: a call that needs an answer it was not given fails. And read no user or system git configuration
 * (`GIT_CONFIG_GLOBAL` needs git 2.32 or later; an older git ignores it and still reads the user's file, which the probe's tool
 * check does not detect).
 */
const NO_PROMPT = { GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1' } as const;

/** `-F` with an empty file: ssh then reads neither `~/.ssh/config` nor the system file. */
const SSH_NO_CONFIG = `-F ${NULL_DEVICE}`;

/** Reset the helper list, so the user's own credential helpers cannot answer in place of the credential chosen here. */
const NO_HELPERS = ['-c', 'credential.helper='] as const;

/**
 * An SSH private key file: only that key (`IdentitiesOnly`), no questions (`BatchMode`), and a host seen for the first time is
 * remembered, not asked about. The path is the one the user named, quoted for the shell git hands the command to.
 */
export function sshKeyAccess(keyPath: string): GitAccess {
  return {
    env: { GIT_SSH_COMMAND: `ssh ${SSH_NO_CONFIG} -i ${quote(keyPath)} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new`, ...NO_PROMPT },
    args: [],
  };
}

/** The user's ssh-agent: `SSH_AUTH_SOCK` comes from the app's own environment (it is on `run-tool`'s list), and any key the agent holds may be offered. */
export function sshAgentAccess(): GitAccess {
  return {
    env: { GIT_SSH_COMMAND: `ssh ${SSH_NO_CONFIG} -o IdentitiesOnly=no -o BatchMode=yes -o StrictHostKeyChecking=accept-new`, ...NO_PROMPT },
    args: [],
  };
}

export type GitPlatform = 'github' | 'ado';

/**
 * HTTPS with the API credential. git asks the helper at `askpassPath` for a user name and a password; the helper reads them from
 * the call's environment. GitHub takes `x-access-token` as the user name with the token as the password; Azure DevOps takes any
 * name that is not empty.
 */
export function apiTokenAccess(token: Secret, platform: GitPlatform, askpassPath: string): GitAccess {
  return {
    env: {
      GIT_ASKPASS: askpassPath,
      PRDASH_ASKPASS_USERNAME: platform === 'github' ? 'x-access-token' : 'prdash',
      PRDASH_ASKPASS_VALUE: token,
      ...NO_PROMPT,
    },
    args: NO_HELPERS,
  };
}

/** A remote URL for an HTTPS call must carry no user name or password: those go through the helper. */
export function hasCredentialsInUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.username !== '' || u.password !== '';
  } catch {
    return /\/\/[^/@\s]*@/.test(url);
  }
}

const SSH_MAGIC = 'openssh-key-v1\u0000';

/**
 * Does this private key file need a passphrase? Only the first few kilobytes are looked at, only the header, and nothing of the
 * key is kept or returned. OpenSSH keys name their cipher (`none` when there is no passphrase); older PEM keys say so in a header.
 * A file that is not a key, or cannot be read, is "no": the probe reports that in its own words.
 */
export async function keyNeedsPassphrase(path: string): Promise<boolean> {
  let head: string;
  try {
    const handle = await open(path, 'r');
    try {
      const buffer = Buffer.alloc(4096);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      head = buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
  if (/-----BEGIN ENCRYPTED PRIVATE KEY-----/.test(head) || /^Proc-Type:\s*4,ENCRYPTED/m.test(head)) return true;
  const body = /-----BEGIN OPENSSH PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+)/.exec(head)?.[1];
  if (body === undefined) return false;
  const raw = Buffer.from(body.replace(/\s+/g, '').slice(0, 96), 'base64');
  if (raw.toString('latin1', 0, SSH_MAGIC.length) !== SSH_MAGIC) return false;
  // A truncated key has the magic and fewer than four bytes after it: not a key we can read, so "no" (#607).
  if (raw.length < SSH_MAGIC.length + 4) return false;
  const length = raw.readUInt32BE(SSH_MAGIC.length);
  const cipher = raw.toString('latin1', SSH_MAGIC.length + 4, SSH_MAGIC.length + 4 + length);
  return cipher !== 'none';
}

export type AgentState = 'keys' | 'no-keys' | 'no-agent' | 'tool-missing';

/** Does the user's ssh-agent answer, and does it hold any key? (`ssh-add -l`: exit 0 lists keys, 1 has none, 2 cannot reach an agent.) */
export async function agentState(run: RunTool): Promise<AgentState> {
  const r = await run({ tool: 'ssh-add', args: ['-l'], timeoutMs: 5_000, maxOutputBytes: 16 * 1024 });
  if (r.outcome === 'not-found') return 'tool-missing';
  if (r.ok) return 'keys';
  return r.code === 1 ? 'no-keys' : 'no-agent';
}

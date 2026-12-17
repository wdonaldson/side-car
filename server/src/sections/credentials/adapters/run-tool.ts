// The one place the credentials section starts a process (F12 plan D3, ADR-0005, ADR-0016). Everything that needs a tool (the
// `gh` and `az` logins, the OS keychain, `ssh-add`, the git probe) calls `runTool`, so these rules hold for all of them:
//
// - the program is one of a fixed set, found by name on PATH (a test can point a name at a fake);
// - the arguments are a list, never a command line, and there is no shell;
// - the child starts in a neutral folder (the system's temporary one), never in the app's working directory, which may be a checkout;
// - the child gets an allowlisted environment, not the app's own, plus the few variables the caller names for this one call;
// - it has a time limit and an output limit, and is killed with its process group when either is passed;
// - stdout comes back as bytes, for the reader that wants a secret and no one else; stderr and every message are scrubbed of
//   anything token-shaped before they can reach a log or an error.
//
// A test fails when `child_process` is imported anywhere else in the section, and the dependency rule allows only this file.

import { Secret, redactString } from '@prdash/core';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';

export const TOOLS = ['gh', 'az', 'security', 'secret-tool', 'ssh-add', 'git', 'ssh'] as const;
export type ToolName = (typeof TOOLS)[number];

/** What a child may inherit from the app's environment: where to find programs, who the user is, the agent, proxies and CAs. */
export const INHERITED_ENV: readonly string[] = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR',
  'SSH_AUTH_SOCK', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'all_proxy',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'GIT_SSL_CAINFO', 'CURL_CA_BUNDLE', 'REQUESTS_CA_BUNDLE', 'NODE_EXTRA_CA_CERTS',
];

/** Variables a caller may set for one call: git's own, and `PRDASH_`-prefixed ones the helper programs read. */
const CALL_ENV = /^(?:GIT_SSH_COMMAND|GIT_ASKPASS|GIT_TERMINAL_PROMPT|GIT_CONFIG_NOSYSTEM|GIT_CONFIG_GLOBAL|GH_HOST|PRDASH_[A-Z0-9_]+)$/;

export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024;
const MAX_STDERR_BYTES = 16 * 1024;
const MAX_ARG_LENGTH = 4096;

export interface RunToolRequest {
  tool: ToolName;
  args: readonly string[];
  /** Variables for this call only. A `Secret` is revealed here and nowhere else. */
  env?: Readonly<Record<string, string | Secret>>;
  timeoutMs?: number;
  maxOutputBytes?: number;
}

export type RunToolOutcome = 'exited' | 'timed-out' | 'output-too-long' | 'not-found' | 'error';

export interface RunToolResult {
  outcome: RunToolOutcome;
  /** True only for `exited` with code 0. */
  ok: boolean;
  /** The exit code, or null when the process did not exit by itself. */
  code: number | null;
  /** Bytes, as the tool wrote them. Hand them to a secret reader and nowhere else; never log them. */
  stdout: Buffer;
  /** What the tool said on stderr, cut to 16 KiB and scrubbed. Safe to show. */
  stderr: string;
}

export type RunTool = (request: RunToolRequest) => Promise<RunToolResult>;

export interface RunToolOptions {
  /** The environment children inherit from: the composition root passes the app's own, and only the allowlist of it reaches a child. */
  env: NodeJS.ProcessEnv;
  /** A path for a tool name, in place of finding it on PATH. For tests. */
  toolPaths?: Partial<Record<ToolName, string>>;
  /**
   * Where a tool starts. Not the app's own working directory, which may be a checkout: a tool that keeps state beside where it
   * runs (`gh` does when it has no home) must not write into one. Defaults to the system's temporary folder.
   */
  cwd?: string;
}

const empty = (outcome: RunToolOutcome, stderr = ''): RunToolResult => ({ outcome, ok: false, code: null, stdout: Buffer.alloc(0), stderr });

function childEnv(parent: NodeJS.ProcessEnv, call: RunToolRequest['env']): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of INHERITED_ENV) {
    const v = parent[name];
    if (typeof v === 'string') env[name] = v;
  }
  for (const [name, value] of Object.entries(call ?? {})) {
    if (!CALL_ENV.test(name)) throw new Error(`The variable ${name} may not be set for a tool.`);
    env[name] = value instanceof Secret ? value.reveal() : value;
  }
  return env;
}

export function createRunTool(options: RunToolOptions): RunTool {
  const parent = options.env;

  return (request) =>
    new Promise<RunToolResult>((resolve) => {
      if (!(TOOLS as readonly string[]).includes(request.tool)) return resolve(empty('error', 'That tool is not one the app starts.'));
      if (request.args.some((a) => typeof a !== 'string' || a.includes('\u0000') || a.length > MAX_ARG_LENGTH)) return resolve(empty('error', 'An argument is not plain text.'));
      let env: Record<string, string>;
      try {
        env = childEnv(parent, request.env);
      } catch (e) {
        return resolve(empty('error', redactString(e instanceof Error ? e.message : String(e))));
      }

      const limit = request.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
      const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let outBytes = 0;
      let errBytes = 0;
      let outcome: RunToolOutcome | undefined;
      let settled = false;

      const child = spawn(options.toolPaths?.[request.tool] ?? request.tool, [...request.args], {
        env,
        cwd: options.cwd ?? tmpdir(),
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32', // its own process group, so a stuck tool and its children can be killed together
      });

      const stop = (why: RunToolOutcome): void => {
        outcome ??= why;
        try {
          if (child.pid !== undefined && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
        } catch {
          // already gone
        }
      };
      const timer = setTimeout(() => stop('timed-out'), timeoutMs);

      const finish = (code: number | null, fallback: RunToolOutcome): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const o = outcome ?? fallback;
        resolve({ outcome: o, ok: o === 'exited' && code === 0, code: o === 'exited' ? code : null, stdout: Buffer.concat(out), stderr: redactString(Buffer.concat(err).toString('utf8')) });
      };

      child.stdout.on('data', (chunk: Buffer) => {
        outBytes += chunk.length;
        if (outBytes > limit) {
          out.push(chunk.subarray(0, Math.max(0, chunk.length - (outBytes - limit))));
          stop('output-too-long');
        } else out.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (errBytes < MAX_STDERR_BYTES) err.push(chunk.subarray(0, MAX_STDERR_BYTES - errBytes));
        errBytes += chunk.length;
      });
      child.on('error', (e: NodeJS.ErrnoException) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(e.code === 'ENOENT' ? empty('not-found') : empty('error', redactString(e.message)));
      });
      child.on('close', (code) => finish(code, 'exited'));
    });
}

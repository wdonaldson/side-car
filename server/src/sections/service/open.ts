import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { serviceInfoPath } from './data-dir.js';
import { issueLaunchCode, launchUrl, readToken } from './launch-code.js';
import { realProcessOps, type ProcessOps } from './processes.js';

/**
 * `prdash open` (ADR-0020): open the running app in the default browser without the token in the URL. It reads the token
 * file, makes a one-time launch code from it (launch-code.ts), and gives the browser `http://127.0.0.1:<port>/?launch=<code>`.
 * The code works once and for a minute, so the address, the browser history and the opener's command line hold nothing
 * that can be used again. The token itself is never printed, passed or put in a URL.
 */

export interface Opener {
  open(url: string): Promise<void>;
}

export type OpenResult =
  | { kind: 'opened' }
  /** `--print`: the launch URL, for a browser this machine cannot start (a remote session). Single-use, like the code in it. */
  | { kind: 'printed'; url: string }
  | { kind: 'failed'; error: string; url: string }
  | { kind: 'not-running' }
  | { kind: 'no-token' };

export interface OpenDeps {
  dataDir: string;
  now: () => number;
  opener: Opener;
  processes?: ProcessOps;
  /** Print the launch URL instead of opening it. */
  print?: boolean;
}

export async function openApp(deps: OpenDeps): Promise<OpenResult> {
  const processes = deps.processes ?? realProcessOps;
  let info: { pid: number; url: string };
  try {
    info = JSON.parse(readFileSync(serviceInfoPath(deps.dataDir), 'utf8')) as { pid: number; url: string };
  } catch {
    return { kind: 'not-running' };
  }
  if (!processes.alive(info.pid)) return { kind: 'not-running' };
  const token = readToken(deps.dataDir);
  if (token === undefined) return { kind: 'no-token' };

  const url = launchUrl(info.url, issueLaunchCode(token, deps.now()));
  if (deps.print === true) return { kind: 'printed', url };
  try {
    await deps.opener.open(url);
    return { kind: 'opened' };
  } catch (e) {
    return { kind: 'failed', error: e instanceof Error ? e.message : String(e), url };
  }
}

/** What to run to open `url`: `$BROWSER` when set (the common convention, a command and its arguments), else the system's opener. */
export function openerCommand(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>, url: string): { file: string; args: string[] } {
  const custom = env['BROWSER']?.trim();
  if (custom !== undefined && custom !== '') {
    const [file, ...args] = custom.split(/\s+/) as [string, ...string[]];
    return { file, args: [...args, url] };
  }
  if (platform === 'darwin') return { file: 'open', args: [url] };
  if (platform === 'win32') return { file: 'rundll32', args: ['url.dll,FileProtocolHandler', url] };
  return { file: 'xdg-open', args: [url] };
}

const run = promisify(execFile);

export function createRealOpener(platform: NodeJS.Platform, env: Readonly<Record<string, string | undefined>>): Opener {
  return {
    async open(url) {
      const { file, args } = openerCommand(platform, env, url);
      try {
        await run(file, args, { timeout: 15_000 });
      } catch (e) {
        // The message must not carry the URL (argv): say what was run, not with what.
        throw new Error(`could not start a browser with \`${file}\` (${(e as NodeJS.ErrnoException).code ?? 'failed'})`, { cause: e });
      }
    },
  };
}

export interface FakeOpener extends Opener {
  readonly opened: string[];
}

export function createFakeOpener(opts: { fail?: string } = {}): FakeOpener {
  const opened: string[] = [];
  return {
    opened,
    open(url) {
      if (opts.fail !== undefined) return Promise.reject(new Error(opts.fail));
      opened.push(url);
      return Promise.resolve();
    },
  };
}

/**
 * The service's address with no query and no fragment: what a terminal or a log may show. `ServiceHandle.url` carries the launch token
 * for callers in this process (the dev server, tests); a bin that prints an address prints this one, and `prdash open` hands the
 * browser a one-time launch code (ADR-0005, ADR-0020).
 */
export function addressWithoutToken(url: string): string {
  const u = new URL(url);
  u.search = '';
  u.hash = '';
  return u.toString();
}

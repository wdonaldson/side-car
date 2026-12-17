// The program git runs to ask for a username or a password (`GIT_ASKPASS`), for the `api-token` git kind (F12 T009, plan D7).
// It prints what two environment variables of that one call hold, so the token is in the child's environment only: never in a
// URL, an argument or a file. Written out from here (not shipped as a loose file) so it exists wherever the server is built.

import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const ASKPASS_FILE = 'askpass.sh';

/** git calls it with the prompt as its one argument: `Username for '...'` or `Password for '...'`. */
export const ASKPASS_SCRIPT = `#!/bin/sh
# Answers git's credential prompts from the environment of this one call. Prints nothing else and keeps nothing.
case "$1" in
  Username*) printf '%s\\n' "$PRDASH_ASKPASS_USERNAME" ;;
  *) printf '%s\\n' "$PRDASH_ASKPASS_VALUE" ;;
esac
`;

/**
 * Writes the helper into `dir` (owner-only) and returns its path. The content and the mode are checked every time: a file that
 * differs, or is not exactly `0700` (a group-writable helper could be swapped for one that prints the token), is replaced by a
 * temporary file renamed over it, so a git call running at that moment sees the old helper or the new one, never half of one.
 */
export async function installAskpass(dir: string): Promise<string> {
  const path = join(dir, ASKPASS_FILE);
  const current = await readFile(path, 'utf8').catch(() => undefined);
  const mode = await stat(path).then((st) => st.mode & 0o777, () => undefined);
  const modeOk = process.platform === 'win32' || mode === 0o700;
  if (current === ASKPASS_SCRIPT && modeOk) return path;
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(temporary, ASKPASS_SCRIPT, { mode: 0o700, flag: 'wx' });
    await chmod(temporary, 0o700);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return path;
}

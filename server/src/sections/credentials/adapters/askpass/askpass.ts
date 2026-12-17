// The program git runs to ask for a username or a password (`GIT_ASKPASS`), for the `api-token` git kind (F12 T009, plan D7).
// It prints what two environment variables of that one call hold, so the token is in the child's environment only: never in a
// URL, an argument or a file. Written out from here (not shipped as a loose file) so it exists wherever the server is built.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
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

/** Writes the helper into `dir` (owner-only) when it is not already there as it should be, and returns its path. */
export async function installAskpass(dir: string): Promise<string> {
  const path = join(dir, ASKPASS_FILE);
  const current = await readFile(path, 'utf8').catch(() => undefined);
  if (current !== ASKPASS_SCRIPT) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(path, ASKPASS_SCRIPT, { mode: 0o700 });
  }
  return path;
}

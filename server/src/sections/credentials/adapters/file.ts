// The `file` kind: a token kept in a file the user manages (F12 T006, ADR-0005). The file is read at each call and the value is
// held in a `Secret` for that call only, so a replaced file is used by the next call with nothing to invalidate.

import { Secret } from '@prdash/core';
import { open } from 'node:fs/promises';
import { CredentialUnavailable } from '../domain/errors.js';

/** A token file is a few dozen bytes. Anything larger is not one, and is not read whole. */
export const MAX_TOKEN_FILE_BYTES = 64 * 1024;

/**
 * Reads the first non-empty line of the file, trimmed. `name` is what the user calls the credential and is all an error says
 * about it. Throws `CredentialUnavailable` for a file that is missing, cannot be read (a folder, no permission, too large),
 * or holds nothing.
 */
export async function readTokenFile(path: string, name: string): Promise<Secret> {
  let text: string;
  try {
    const handle = await open(path, 'r');
    try {
      const { size } = await handle.stat();
      if (size > MAX_TOKEN_FILE_BYTES) throw new CredentialUnavailable('unreadable', name);
      const buffer = Buffer.alloc(Math.min(size, MAX_TOKEN_FILE_BYTES));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      text = buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  } catch (e) {
    if (e instanceof CredentialUnavailable) throw e;
    throw new CredentialUnavailable((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable', name);
  }
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '');
  if (line === undefined) throw new CredentialUnavailable('empty', name);
  return new Secret(line);
}

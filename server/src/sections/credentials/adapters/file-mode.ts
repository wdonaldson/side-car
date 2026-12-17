// The permission bits of a file (F12 T019). Only the bits are read: never the file's content.

import { stat } from 'node:fs/promises';

/** The mode's permission bits (`0o644`), or undefined when the file cannot be stat-ed (it is missing, or not reachable). */
export async function fileModeOf(path: string): Promise<number | undefined> {
  try {
    return (await stat(path)).mode & 0o777;
  } catch {
    return undefined;
  }
}

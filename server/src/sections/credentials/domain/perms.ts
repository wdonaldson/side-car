// Permission warnings (F12 T019, AC-F12-4.1): a token file or key that others can read is a warning on the source. Pure: the mode
// comes from the adapter that stat-ed the file, and the platform says whether modes mean anything.

import type { CredentialPermsWarningName } from './store.js';

export interface PermsFinding {
  warning: CredentialPermsWarningName;
  /** The permission bits as chmod writes them: `0640`, `0644`, `0777`. */
  mode: string;
}

/** The bits that give anyone but the owner a way in: the group's and the world's. */
export const OTHERS_MASK = 0o077;

/** `0o644` as `0644`. Only the permission bits are named. */
export const modeText = (mode: number): string => `0${(mode & 0o777).toString(8).padStart(3, '0')}`;

/**
 * Whether a file with this mode is loose. Any group or world bit is: world-readable when a world bit is set (it is the worse
 * case, and named first), group-readable otherwise. Nothing is said where there is no mode to read (no stat answer, or a
 * platform without modes, as Windows is).
 */
export function permsFinding(mode: number | undefined, platform: NodeJS.Platform): PermsFinding | undefined {
  if (mode === undefined || platform === 'win32') return undefined;
  if ((mode & OTHERS_MASK) === 0) return undefined;
  return { warning: (mode & 0o007) !== 0 ? 'world-readable' : 'group-readable', mode: modeText(mode) };
}

// Why a credential could not be read right now (F12 plan D2). Sync turns it into the job's `credential` wait and the panel into
// a sentence; neither needs the value, and nothing here ever holds one. The message names the credential by the name the user
// gave it and the reason in fixed words, never a path under the user's home or any text a file or a tool produced.

export const UNAVAILABLE_REASONS = ['missing', 'unreadable', 'empty', 'keychain-denied', 'cli-not-logged-in', 'tool-missing', 'timed-out'] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

const WORDS: Record<UnavailableReason, string> = {
  missing: 'the file is missing',
  unreadable: 'the file cannot be read',
  empty: 'the file is empty',
  'keychain-denied': 'the keychain did not give it up',
  'cli-not-logged-in': 'the command-line tool is not signed in',
  'tool-missing': 'the command-line tool is not installed',
  'timed-out': 'it took too long to read',
};

export class CredentialUnavailable extends Error {
  constructor(readonly reason: UnavailableReason, readonly credentialName: string) {
    super(`The credential "${credentialName}" is unavailable: ${WORDS[reason]}.`);
    this.name = 'CredentialUnavailable';
  }
}

export const isCredentialUnavailable = (e: unknown): e is CredentialUnavailable => e instanceof CredentialUnavailable;

import { describe, expect, it } from 'vitest';
import { CredentialUnavailable, UNAVAILABLE_REASONS, isCredentialUnavailable } from '../domain/errors.js';

// F12 T006: what a credential that cannot be read says. Fixed words per reason, the user's name for the credential, no value.

describe('CredentialUnavailable', () => {
  it('has a sentence for every reason that names the credential and nothing else', () => {
    for (const reason of UNAVAILABLE_REASONS) {
      const e = new CredentialUnavailable(reason, 'Fabrikam keychain item');
      expect(e).toBeInstanceOf(Error);
      expect(e.reason).toBe(reason);
      expect(e.message).toMatch(/^The credential "Fabrikam keychain item" is unavailable: [a-z -]+\.$/);
    }
  });

  it('is recognised by type, not by its text', () => {
    expect(isCredentialUnavailable(new CredentialUnavailable('empty', 'x'))).toBe(true);
    expect(isCredentialUnavailable(new Error('The credential "x" is unavailable'))).toBe(false);
    expect(isCredentialUnavailable(undefined)).toBe(false);
  });
});

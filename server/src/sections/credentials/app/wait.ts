// A credential that cannot be read makes a job wait; it does not fail it (F12 T013, ADR-0009). The wait holds the credential's
// name and the reason in fixed words, so the Jobs panel and the log can show it as it is.

import { JobWaitError } from '../../storage/index.js';
import { isCredentialUnavailable } from '../domain/errors.js';

/** The wait for a `CredentialUnavailable`, or undefined for any other error. The job comes back for it when the user has fixed the credential. */
export function credentialWait(error: unknown): JobWaitError | undefined {
  return isCredentialUnavailable(error) ? new JobWaitError('credential', error.message) : undefined;
}

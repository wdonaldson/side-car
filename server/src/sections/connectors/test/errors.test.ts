import { connectorErrorProblems } from '@prdash/contracts/kits/source-connector-shapes';
import { describe, expect, it } from 'vitest';
import { ConnectorFailure, asConnectorFailure, noAccess, notFound, rateLimited, ssoRequired, unauthorized, unreachable } from '../domain/errors.js';

// F01 T002: what a connector throws, whatever the platform. Sync reads `code` and `retryAt` and never parses a message.

const CANARY = 'canary-token-do-not-use-0000';

describe('connector failures', () => {
  it('carry a code, and a retry time on a rate limit, and satisfy the contract kit', () => {
    const limited = rateLimited({ retryAt: 1_700_000_900_000, status: 403, what: 'GitHub secondary rate limit' });
    expect(limited).toBeInstanceOf(ConnectorFailure);
    expect(limited).toBeInstanceOf(Error);
    expect(limited).toMatchObject({ code: 'rate-limited', retryAt: 1_700_000_900_000, status: 403 });
    for (const e of [limited, noAccess({ what: 'org acme' }), ssoRequired({ what: 'org acme', authorizeUrl: 'https://github.com/orgs/acme/sso' }), unauthorized({}), notFound({ what: 'pull request' }), unreachable({ cause: new Error('ECONNRESET') })]) {
      expect(connectorErrorProblems(e)).toEqual([]);
    }
  });

  it('says what to do for an SSO-required token', () => {
    expect(ssoRequired({ what: 'org acme', authorizeUrl: 'https://github.com/orgs/acme/sso' }).message).toMatch(/authorize.*token.*https:\/\/github\.com\/orgs\/acme\/sso/i);
  });

  it('never carries a credential, even when the platform echoed it back', () => {
    const e = unauthorized({ what: `Bad credentials for Bearer ${CANARY}` }, [CANARY]);
    expect(e.message).not.toContain(CANARY);
    expect(String(e.stack)).not.toContain(CANARY);
    expect(connectorErrorProblems(e, CANARY)).toEqual([]);
  });

  it('keep the cause for the log without putting it in the message', () => {
    const cause = new Error(`socket hang up ${CANARY}`);
    const e = unreachable({ cause }, [CANARY]);
    expect(e.cause).toBe(cause);
    expect(e.message).not.toContain(CANARY);
  });

  it('turn a platform response into the right failure', () => {
    const at = 1_700_000_000_000;
    expect(asConnectorFailure({ status: 401 })).toMatchObject({ code: 'unauthorized' });
    expect(asConnectorFailure({ status: 404 })).toMatchObject({ code: 'not-found' });
    expect(asConnectorFailure({ status: 403, headers: { 'x-github-sso': 'required; url=https://github.com/orgs/acme/sso' } })).toMatchObject({ code: 'sso-required' });
    expect(asConnectorFailure({ status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(at / 1000 + 600) } }, { now: at })).toMatchObject({ code: 'rate-limited', retryAt: at + 600_000 });
    expect(asConnectorFailure({ status: 429, headers: { 'retry-after': '90' } }, { now: at })).toMatchObject({ code: 'rate-limited', retryAt: at + 90_000 });
    expect(asConnectorFailure({ status: 403 })).toMatchObject({ code: 'no-access' });
    expect(asConnectorFailure({ status: 503 })).toMatchObject({ code: 'unreachable' });
  });

  it('gives a rate limit with no usable time a bounded default rather than none', () => {
    const e = asConnectorFailure({ status: 429 }, { now: 1_000_000 });
    expect(e.retryAt).toBe(1_000_000 + 60_000);
  });
});

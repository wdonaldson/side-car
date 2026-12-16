import type { ConnectorError, ConnectorErrorCode } from '@prdash/contracts';
import { redactString } from '@prdash/core';

/**
 * What a connector throws, whatever the platform (`ConnectorError` in the source-connector contract). Sync reads `code` and
 * `retryAt` and never parses a message. A message is written for a person, so it says what happened and what to do, and it
 * is scrubbed of the credentials it was told about and of anything token-shaped before it is made: platforms echo back
 * the header they were given, and a log or the UI must not carry it.
 */
export class ConnectorFailure extends Error implements ConnectorError {
  readonly code: ConnectorErrorCode;
  readonly retryAt?: number;
  readonly status?: number;

  constructor(code: ConnectorErrorCode, message: string, opts: { retryAt?: number; status?: number; cause?: unknown; secrets?: readonly string[] } = {}) {
    super(scrub(message, opts.secrets), opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'ConnectorFailure';
    this.code = code;
    if (opts.retryAt !== undefined) this.retryAt = opts.retryAt;
    if (opts.status !== undefined) this.status = opts.status;
    if (opts.secrets !== undefined && this.stack !== undefined) this.stack = scrub(this.stack, opts.secrets);
  }
}

function scrub(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const s of secrets) if (s !== '') out = out.split(s).join('[redacted]');
  return redactString(out);
}

interface Common {
  /** What was being read: `org acme`, `pull request`. */
  what?: string;
  status?: number;
  cause?: unknown;
}
const of = (c: Common): string => c.what ?? 'the platform';

export const rateLimited = (o: Common & { retryAt: number }, secrets?: readonly string[]): ConnectorFailure =>
  new ConnectorFailure('rate-limited', `${of(o)} says to slow down. This source pauses and retries at ${new Date(o.retryAt).toISOString()}.`, { retryAt: o.retryAt, ...(o.status === undefined ? {} : { status: o.status }), ...(o.cause === undefined ? {} : { cause: o.cause }), ...(secrets === undefined ? {} : { secrets }) });
export const noAccess = (o: Common, secrets?: readonly string[]): ConnectorFailure =>
  new ConnectorFailure('no-access', `This credential cannot read ${of(o)}. Ask for access, or exclude it from this source.`, { status: o.status ?? 403, ...(o.cause === undefined ? {} : { cause: o.cause }), ...(secrets === undefined ? {} : { secrets }) });
export const ssoRequired = (o: Common & { authorizeUrl?: string }, secrets?: readonly string[]): ConnectorFailure =>
  new ConnectorFailure('sso-required', `${of(o)} needs single sign-on. Authorize this token for the organisation${o.authorizeUrl === undefined ? '' : ` at ${o.authorizeUrl}`}, then sync again.`, { status: o.status ?? 403, ...(o.cause === undefined ? {} : { cause: o.cause }), ...(secrets === undefined ? {} : { secrets }) });
export const unauthorized = (o: Common, secrets?: readonly string[]): ConnectorFailure =>
  new ConnectorFailure('unauthorized', `The platform did not accept this credential${o.what === undefined ? '' : ` (${o.what})`}. It may have expired or been revoked: check it in Settings.`, { status: o.status ?? 401, ...(o.cause === undefined ? {} : { cause: o.cause }), ...(secrets === undefined ? {} : { secrets }) });
export const notFound = (o: Common, secrets?: readonly string[]): ConnectorFailure =>
  new ConnectorFailure('not-found', `${of(o)} was not found. It may have been deleted, renamed or moved.`, { status: o.status ?? 404, ...(o.cause === undefined ? {} : { cause: o.cause }), ...(secrets === undefined ? {} : { secrets }) });
export const unreachable = (o: Common, secrets?: readonly string[]): ConnectorFailure =>
  new ConnectorFailure('unreachable', `${of(o)} could not be reached. The app keeps working from its cache and tries again on the next sync.`, { ...(o.status === undefined ? {} : { status: o.status }), ...(o.cause === undefined ? {} : { cause: o.cause }), ...(secrets === undefined ? {} : { secrets }) });

const DEFAULT_RETRY_MS = 60_000;

/**
 * The failure a platform response means, from its status and headers alone (headers lower-cased). GitHub: `x-ratelimit-remaining`
 * 0 with `x-ratelimit-reset` (epoch seconds), `retry-after` for secondary limits, `x-github-sso` for SSO. Azure DevOps: 429 or
 * 503 with `Retry-After`. A limit with no usable time gets a bounded default so a source never retries in a loop or never.
 */
export function asConnectorFailure(res: { status: number; headers?: Readonly<Record<string, string | undefined>> }, opts: { now?: number; what?: string; secrets?: readonly string[] } = {}): ConnectorFailure {
  const h = res.headers ?? {};
  const now = opts.now ?? Date.now();
  const c: Common = { status: res.status, ...(opts.what === undefined ? {} : { what: opts.what }) };
  const retryAt = (): number => {
    const after = Number(h['retry-after']);
    if (h['retry-after'] !== undefined && Number.isFinite(after) && after >= 0) return now + after * 1000;
    const reset = Number(h['x-ratelimit-reset']);
    if (h['x-ratelimit-reset'] !== undefined && Number.isFinite(reset) && reset * 1000 > now) return reset * 1000;
    return now + DEFAULT_RETRY_MS;
  };
  if (res.status === 401) return unauthorized(c, opts.secrets);
  if (res.status === 404) return notFound(c, opts.secrets);
  if (res.status === 429) return rateLimited({ ...c, retryAt: retryAt() }, opts.secrets);
  if (res.status === 403) {
    const sso = h['x-github-sso'];
    if (sso !== undefined) return ssoRequired({ ...c, ...(/url=(\S+)/.exec(sso)?.[1] === undefined ? {} : { authorizeUrl: /url=(\S+)/.exec(sso)?.[1] as string }) }, opts.secrets);
    if (h['x-ratelimit-remaining'] === '0' || h['retry-after'] !== undefined) return rateLimited({ ...c, retryAt: retryAt() }, opts.secrets);
    return noAccess(c, opts.secrets);
  }
  if (res.status >= 500) return h['retry-after'] === undefined ? unreachable(c, opts.secrets) : rateLimited({ ...c, retryAt: retryAt() }, opts.secrets);
  return unreachable(c, opts.secrets);
}

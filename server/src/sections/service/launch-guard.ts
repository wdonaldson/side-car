/**
 * The local service's front door (ADR-0002, ADR-0019, AC-F00-4.1). Every request must pass, in order:
 *   1. it arrived on a loopback address (defence in depth if a socket is ever opened wider);
 *   2. the Host header names this machine and the port the service listens on (stops DNS rebinding);
 *   3. any Origin header is this service's own origin (stops other websites; there is no CORS to relax this);
 *   4. it carries the per-launch token, in the query once and then in an HttpOnly SameSite=Strict cookie named for the port
 *      (`prdash_token_<port>`: browsers share cookies across the ports of one host, so one name would let two copies sign each
 *      other out, AC-F18-8.15); or a one-time
 *      launch code (from `prdash open`, launch-code.ts) which sets that cookie and redirects to the same page without it.
 * Every response says no-referrer (the launch URL carries the token), nosniff and frame-deny. Refusals are 403 for
 * 1-3 and 401 for 4, with no CORS headers. The token is compared in constant time and never
 * echoed.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import cookie from '@fastify/cookie';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { TOKEN_PARAM, tokenCookieName } from '@prdash/shared';
import { LAUNCH_PARAM, type LaunchVerifier } from './launch-code.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Identifies the launch session of an authenticated request (a hash of the launch token). */
    launchSession: string;
  }
}

export interface LaunchGuardOptions {
  /** Launch token; every request must carry it (query once, then cookie). */
  readonly token: string;
  /** Accepts a one-time launch code in place of the token (`prdash open`). Without one, only the token works. */
  readonly launch?: LaunchVerifier;
}

const HOSTNAME = String.raw`(\[::1\]|127\.0\.0\.1|localhost)`;
const HOST_HEADER = new RegExp(`^${HOSTNAME}(?::(\\d{1,5}))?$`);
const ORIGIN = new RegExp(`^http://${HOSTNAME}(?::(\\d{1,5}))?$`);

/** True for 127.0.0.0/8, ::1 and their IPv4-mapped forms; false for wildcard, LAN and empty addresses. */
export function isLoopbackAddress(address: string): boolean {
  const a = address.toLowerCase().replace(/^::ffff:/, '');
  return a === '::1' || /^127(\.\d{1,3}){3}$/.test(a);
}

/** Whether a Host header names this machine and, when the port is known, the port the service listens on. */
export function hostAllowed(header: string | undefined, listenPort?: number): boolean {
  const m = HOST_HEADER.exec((header ?? '').toLowerCase());
  if (m === null) return false;
  return listenPort === undefined || Number(m[2] ?? 80) === listenPort; // no port in the header means 80
}

/** Whether an Origin header is absent or is this service's own origin (same port as the Host header). */
export function originAllowed(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (origin === undefined) return true;
  const o = ORIGIN.exec(origin.toLowerCase());
  const h = HOST_HEADER.exec((hostHeader ?? '').toLowerCase());
  if (o === null || h === null) return false;
  return Number(o[2] ?? 80) === Number(h[2] ?? 80);
}

const sameToken = (given: unknown, expected: string): boolean => {
  if (typeof given !== 'string') return false;
  const x = Buffer.from(given);
  const y = Buffer.from(expected);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** The port this request reached: the socket's own, else the Host header's (an injected request has no socket), else 80. */
const portOf = (req: { raw: { socket: { localPort?: number | undefined } }; headers: { host?: string | undefined } }): number =>
  req.raw.socket.localPort ?? Number(HOST_HEADER.exec((req.headers.host ?? '').toLowerCase())?.[2] ?? 80);

export async function installLaunchGuard(app: FastifyInstance, opts: LaunchGuardOptions): Promise<void> {
  await app.register(cookie);
  app.decorateRequest('launchSession', '');
  const session = createHash('sha256').update(opts.token).digest('hex');

  app.addHook('onRequest', async (req, reply) => {
    void reply.header('Referrer-Policy', 'no-referrer').header('X-Content-Type-Options', 'nosniff').header('X-Frame-Options', 'DENY');
    const forbid = (): FastifyReply => reply.code(403).type('text/plain').send('Forbidden');
    const local = req.raw.socket.localAddress;
    // `inject` has no socket address; a real connection always has one.
    if (local !== undefined && !isLoopbackAddress(local)) return forbid();
    if (!hostAllowed(req.headers.host, req.raw.socket.localPort)) return forbid();
    if (!originAllowed(req.headers.origin, req.headers.host)) return forbid();

    const cookieName = tokenCookieName(portOf(req));
    const fromQuery = (req.query as Record<string, unknown>)[TOKEN_PARAM];
    if (sameToken(fromQuery, opts.token)) {
      req.launchSession = session;
      void reply.setCookie(cookieName, opts.token, { path: '/', httpOnly: true, sameSite: 'strict' });
      return;
    }
    const code = (req.query as Record<string, unknown>)[LAUNCH_PARAM];
    if (opts.launch !== undefined && typeof code === 'string' && opts.launch.consume(code)) {
      void reply.setCookie(cookieName, opts.token, { path: '/', httpOnly: true, sameSite: 'strict' });
      // Same page, no credential in the address bar or the history.
      return reply.code(302).header('Location', req.url.split('?')[0] || '/').send();
    }
    if (sameToken(req.cookies[cookieName], opts.token)) {
      req.launchSession = session;
      return;
    }
    return reply.code(401).type('text/plain').send('Run `prdash open` to open PR Review Dash.');
  });
}

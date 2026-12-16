/** Faults the mock can inject, per server (`mock.faults`) or per request (`x-mock-fault` header). */

import { FaultSet as SharedFaultSet, parseOffline, type FaultScope, type OfflineFault } from '@prdash/mock-shared';

export type Fault = FaultScope &
  (
    | { kind: 'primary-rate-limit'; status?: 403 | 429 }
    | { kind: 'secondary-rate-limit'; status?: 403 | 429; retryAfterSeconds?: number }
    | { kind: 'expired-token' }
    | { kind: 'sso-required'; org?: string }
    | { kind: 'server-error'; status?: 500 | 502 | 503 | 504 }
    | { kind: 'latency'; ms: number }
    | { kind: 'partial-pages'; perPage?: number }
    | OfflineFault
  );

export type FaultKind = Fault['kind'];

export const FAULT_KINDS: readonly FaultKind[] = [
  'primary-rate-limit', 'secondary-rate-limit', 'expired-token', 'sso-required', 'server-error', 'latency', 'partial-pages', 'offline',
];

/** The faults active on the server. */
export class FaultSet extends SharedFaultSet<Fault> {}

/** `latency:250,server-error:503` to faults. Throws on an unknown name or a bad argument. */
export function parseFaultHeader(value: string): Fault[] {
  return value.split(',').map((part) => {
    const [name = '', arg, rest] = part.trim().split(':');
    if (name === 'offline') return parseOffline(arg, rest);
    const num = arg === undefined || arg === '' ? undefined : Number(arg);
    if (num !== undefined && !Number.isInteger(num)) throw new Error(`Bad argument "${arg}" for fault "${name}"`);
    switch (name) {
      case 'primary-rate-limit': return num === 429 ? { kind: name, status: 429 } : { kind: name };
      case 'secondary-rate-limit': return num === undefined ? { kind: name } : { kind: name, retryAfterSeconds: num };
      case 'expired-token': return { kind: name };
      case 'sso-required': return { kind: name };
      case 'server-error': return num === undefined ? { kind: name } : { kind: name, status: num as 500 };
      case 'latency': return { kind: name, ms: num ?? 1000 };
      case 'partial-pages': return num === undefined ? { kind: name } : { kind: name, perPage: num };
      default: throw new Error(`Unknown fault "${name}". Known: ${FAULT_KINDS.join(', ')}`);
    }
  });
}

/** One fault from the control endpoint: a header-form string (`server-error:503`), or an object with a known `kind`. */
export function faultFromJson(raw: unknown): Fault[] {
  if (typeof raw === 'string') return parseFaultHeader(raw);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('A fault is a string like "latency:250" or an object like {"kind": "latency", "ms": 250}.');
  const f = raw as Record<string, unknown>;
  const kind = f['kind'];
  if (typeof kind !== 'string' || !(FAULT_KINDS as readonly string[]).includes(kind)) throw new Error(`Unknown fault "${String(kind)}". Known: ${FAULT_KINDS.join(', ')}`);
  for (const key of ['ms', 'status', 'perPage', 'retryAfterSeconds', 'forMs', 'times']) {
    if (f[key] !== undefined && !Number.isInteger(f[key])) throw new Error(`"${key}" must be a whole number in fault "${kind}"`);
  }
  if (kind === 'latency' && f['ms'] === undefined) throw new Error('Fault "latency" needs "ms"');
  if (kind === 'offline' && f['mode'] !== 'refused' && f['mode'] !== 'reset') throw new Error('Fault "offline" needs "mode": "refused" or "reset"');
  return [f as unknown as Fault];
}

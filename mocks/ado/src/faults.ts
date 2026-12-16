/** Faults the mock can inject, per server (`mock.faults`) or per request (`x-mock-fault` header). */

import { FaultSet as SharedFaultSet, type FaultScope } from '@prdash/mock-shared';

export type Fault = FaultScope &
  (
    /** 429 with Retry-After and X-RateLimit-* headers and a TF400733 body. */
    | { kind: 'throttle'; retryAfterSeconds?: number }
    /** 401 for a PAT that is known but expired or revoked. */
    | { kind: 'expired-token' }
    | { kind: 'server-error'; status?: 500 | 502 | 503 | 504 }
    | { kind: 'latency'; ms: number }
    /** Caps the page size of paged lists, so clients must follow tokens or `$skip`. */
    | { kind: 'partial-pages'; perPage?: number }
  );

export type FaultKind = Fault['kind'];
export const FAULT_KINDS: readonly FaultKind[] = ['throttle', 'expired-token', 'server-error', 'latency', 'partial-pages'];

/** The faults active on the server. */
export class FaultSet extends SharedFaultSet<Fault> {}

/** `latency:250,server-error:503` to faults. Throws on an unknown name or a bad argument. */
export function parseFaultHeader(value: string): Fault[] {
  return value.split(',').map((part) => {
    const [name = '', arg] = part.trim().split(':');
    const num = arg === undefined || arg === '' ? undefined : Number(arg);
    if (num !== undefined && !Number.isInteger(num)) throw new Error(`Bad argument "${arg}" for fault "${name}"`);
    switch (name) {
      case 'throttle': return num === undefined ? { kind: name } : { kind: name, retryAfterSeconds: num };
      case 'expired-token': return { kind: name };
      case 'server-error': return num === undefined ? { kind: name } : { kind: name, status: num as 500 };
      case 'latency': return { kind: name, ms: num ?? 1000 };
      case 'partial-pages': return num === undefined ? { kind: name } : { kind: name, perPage: num };
      default: throw new Error(`Unknown fault "${name}". Known: ${FAULT_KINDS.join(', ')}`);
    }
  });
}

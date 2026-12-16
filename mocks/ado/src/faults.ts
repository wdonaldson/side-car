/** Faults the mock can inject, per server (`mock.faults`) or per request (`x-mock-fault` header). */

interface Scope {
  /** Apply to this many requests, then stop. Default: until cleared. */
  times?: number;
  /** Only requests whose path (as sent, still percent-encoded) starts with this. */
  pathPrefix?: string;
}

export type Fault = Scope &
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

export class FaultSet {
  readonly #faults: Fault[] = [];

  constructor(initial: readonly Fault[] = []) {
    for (const f of initial) this.add(f);
  }

  add(fault: Fault): void {
    this.#faults.push({ ...fault });
  }

  clear(): void {
    this.#faults.length = 0;
  }

  list(): readonly Fault[] {
    return this.#faults.map((f) => ({ ...f }));
  }

  /** The faults that apply to this request. Spends one use of each fault that has `times`. */
  take(path: string): Fault[] {
    const hit: Fault[] = [];
    for (const f of [...this.#faults]) {
      if (f.pathPrefix !== undefined && !path.startsWith(f.pathPrefix)) continue;
      hit.push(f);
      if (f.times !== undefined && --f.times <= 0) this.#faults.splice(this.#faults.indexOf(f), 1);
    }
    return hit;
  }
}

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

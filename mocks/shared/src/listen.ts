/** Mocks listen on loopback only (ADR-0002); the address is part of the call so it is stated where it is used. */
export interface ListenOptions {
  host?: '127.0.0.1';
  /** 0 (the default) picks a free port. */
  port?: number;
}

/** A bare port, or options, to a loopback listen. Anything but `127.0.0.1` as the host throws. */
export function resolveListen(arg: number | ListenOptions | undefined): { host: '127.0.0.1'; port: number } {
  const o: ListenOptions = typeof arg === 'number' ? { port: arg } : (arg ?? {});
  const host: string = o.host ?? '127.0.0.1';
  if (host !== '127.0.0.1') throw new Error(`A mock listens on loopback (127.0.0.1) only, not "${host}".`);
  return { host: '127.0.0.1', port: o.port ?? 0 };
}

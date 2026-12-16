import type { FastifyInstance } from 'fastify';
import type { ListenOptions } from './listen.js';
import { resolveListen } from './listen.js';

/** What "the network is down" looks like to a client. */
export interface OfflineFault {
  kind: 'offline';
  /**
   * `reset`: the connection is accepted, then dropped before any answer (ECONNRESET).
   * `refused`: the mock stops listening, so a connect fails (ECONNREFUSED), and listens again after `forMs`.
   */
  mode: 'refused' | 'reset';
  /** `refused` only: how long the mock stays unreachable. Default 5000. */
  forMs?: number;
}

export const OFFLINE_MODES = ['refused', 'reset'] as const;

/** `offline`, `offline:reset`, `offline:refused` or `offline:refused:2000`; throws on anything else. Default mode `reset`. */
export function parseOffline(arg: string | undefined, rest: string | undefined): OfflineFault {
  const mode = arg === undefined || arg === '' ? 'reset' : arg;
  if (mode !== 'reset' && mode !== 'refused') throw new Error(`Bad mode "${mode}" for fault "offline". Known: ${OFFLINE_MODES.join(', ')}`);
  if (rest === undefined || rest === '') return { kind: 'offline', mode };
  const forMs = Number(rest);
  if (!Number.isInteger(forMs) || forMs < 0) throw new Error(`Bad duration "${rest}" for fault "offline"`);
  return { kind: 'offline', mode, forMs };
}

/** Listens on loopback, and can stop and resume on the same port to play a refused connection. */
export class LoopbackListener {
  #port = 0;
  #timer: NodeJS.Timeout | undefined;
  #refused = false;

  constructor(private readonly app: FastifyInstance) {}

  get url(): string {
    return `http://127.0.0.1:${this.#port}`;
  }

  get refused(): boolean {
    return this.#refused;
  }

  async listen(options?: number | ListenOptions): Promise<string> {
    await this.app.listen(resolveListen(options));
    const addr = this.app.server.address();
    this.#port = typeof addr === 'object' && addr ? addr.port : 0;
    return this.url;
  }

  /** Stops accepting connections and drops the open ones. With `forMs`, listening resumes by itself. */
  refuse(forMs?: number): void {
    if (this.#refused) return;
    this.#refused = true;
    this.app.server.close();
    this.app.server.closeAllConnections();
    if (forMs !== undefined) {
      this.#timer = setTimeout(() => void this.restore(), forMs);
      this.#timer.unref();
    }
  }

  /** Listens again on the port it had. */
  async restore(): Promise<void> {
    if (!this.#refused) return;
    clearTimeout(this.#timer);
    this.#refused = false;
    await new Promise<void>((resolve, reject) => {
      this.app.server.once('error', reject);
      this.app.server.listen({ host: '127.0.0.1', port: this.#port }, () => {
        this.app.server.off('error', reject);
        resolve();
      });
    });
  }

  dispose(): void {
    clearTimeout(this.#timer);
  }
}

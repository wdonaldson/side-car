import type { MockClock } from './clock.js';

/** One write a client sent: what it was, who sent it and what the mock answered. */
export interface WriteEntry {
  seq: number;
  /** ISO time on the mock's clock. */
  at: string;
  method: string;
  /** Path and query, as sent. */
  url: string;
  /** Who the credentials named; absent when the call was not authenticated. */
  login?: string;
  /** The status the mock answered with: 2xx means the write was applied. */
  status: number;
  /** The JSON body, when there was one. */
  body?: unknown;
}

/**
 * Every write a mock receives, applied or refused. Tests read it to prove that nothing was posted (ADR-0004):
 * `expect(mock.writeLog.list()).toEqual([])` after the app has done its reading, reviewing and agent work.
 */
export class WriteLog {
  readonly #entries: WriteEntry[] = [];
  #seq = 0;

  constructor(private readonly clock: MockClock) {}

  record(entry: Omit<WriteEntry, 'seq' | 'at'>): void {
    this.#entries.push({ seq: ++this.#seq, at: new Date(this.clock.now()).toISOString(), ...entry });
  }

  list(): readonly WriteEntry[] {
    return this.#entries.map((e) => ({ ...e }));
  }

  /** Only the writes the mock applied (status below 300). */
  applied(): readonly WriteEntry[] {
    return this.list().filter((e) => e.status < 300);
  }

  clear(): void {
    this.#entries.length = 0;
  }
}

/** Does this request change anything? A POST is a read when `readOnlyPost` says so (GraphQL queries, git fetches). */
export function isWrite(method: string, path: string, readOnlyPost: boolean): boolean {
  if (path.startsWith('/__mock/')) return false;
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  return !(method === 'POST' && readOnlyPost);
}

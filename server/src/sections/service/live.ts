import websocket from '@fastify/websocket';
import type { ChangeEvent } from '@prdash/contracts';
import type { Logger } from '@prdash/core';
import { LIVE_PATH, type LiveMessage } from '@prdash/shared';
import type { FastifyInstance } from 'fastify';

/**
 * The live channel (ADR-0008): the worker writes change events, SQLite carries them, and the service tails the log and tells the
 * browser which data to read again. A message names keys, never the data (`invalidate`), so nothing about a PR travels on it. The
 * socket is a route like any other: the launch guard (loopback, Host, Origin, token) runs on its upgrade request first.
 */
export interface LiveDeps {
  events: { lastSeq(): Promise<number>; readAfter(seq: number, limit: number): Promise<ChangeEvent[]> };
  /** The keys an event invalidates. A section decides what its events mean for the UI; an event it has no key for adds none. */
  keysFor(event: ChangeEvent): readonly string[];
  /** How often the log is tailed. Default 250 ms: a change reaches the UI well inside a second. */
  pollMs?: number;
  log?: Logger;
}

const DEFAULT_POLL_MS = 250;
const BATCH = 500;
const OPEN = 1;

interface Client { readyState: number; send(data: string): void }

export async function registerLive(app: FastifyInstance, deps: LiveDeps): Promise<void> {
  await app.register(websocket);
  const clients = new Set<Client>();
  let cursor = 0;
  let timer: NodeJS.Timeout | undefined;
  let ticking = false;
  const send = (c: Client, message: LiveMessage): void => {
    if (c.readyState === OPEN) c.send(JSON.stringify(message));
  };

  async function tick(): Promise<void> {
    if (ticking) return;
    ticking = true;
    try {
      for (;;) {
        const batch = await deps.events.readAfter(cursor, BATCH);
        if (batch.length === 0) return;
        cursor = batch[batch.length - 1]?.seq ?? cursor;
        const keys = [...new Set(batch.flatMap((e) => deps.keysFor(e)))];
        if (keys.length > 0) for (const c of clients) send(c, { type: 'invalidate', keys, seq: cursor });
        if (batch.length < BATCH) return;
      }
    } catch (e) {
      deps.log?.warn('live.tail-failed', { error: e instanceof Error ? e.message : String(e) });
    } finally {
      ticking = false;
    }
  }

  app.get(LIVE_PATH, { websocket: true }, async (socket) => {
    // Registered before anything is awaited, so a client that goes away at once is not left in the set.
    const client: Client = socket;
    clients.add(client);
    socket.on('close', () => {
      clients.delete(client);
      if (clients.size === 0 && timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    });
    socket.on('error', () => socket.terminate());
    if (clients.size === 1 && timer === undefined) {
      cursor = await deps.events.lastSeq();
      timer = setInterval(() => void tick(), deps.pollMs ?? DEFAULT_POLL_MS);
      timer.unref();
    }
    send(client, { type: 'hello', seq: cursor });
  });

  app.addHook('onClose', async () => {
    if (timer !== undefined) clearInterval(timer);
    for (const c of clients) (c as unknown as { terminate(): void }).terminate();
  });
}

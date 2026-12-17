import { LIVE_KEY_SYNC_STATUS, LIVE_PATH, type LiveMessage } from '@prdash/shared';

/** Tells `listener` which keys the service says to read again; returns the way to stop listening. */
export type LiveSubscribe = (listener: (keys: readonly string[]) => void) => () => void;

const RECONNECT_MS = 3000;

/**
 * The browser's end of the live channel (ADR-0008): a WebSocket to the service that sent the page, which cookie-authenticates the
 * upgrade like any request. It names data to read again, never the data. A dropped socket is opened again after a few seconds;
 * the chip also reads on its own timer, so a service that is not there yet costs nothing but that timer.
 */
export const browserLive: LiveSubscribe = (listener) => {
  if (typeof WebSocket === 'undefined') return () => undefined;
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const open = (): void => {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    socket = new WebSocket(`${scheme}://${location.host}${LIVE_PATH}`);
    socket.addEventListener('message', (e) => {
      let message: Partial<LiveMessage>;
      try {
        message = JSON.parse(String(e.data)) as Partial<LiveMessage>;
      } catch {
        return;
      }
      if (message.type === 'invalidate' && Array.isArray(message.keys)) listener(message.keys.filter((k): k is string => typeof k === 'string'));
    });
    socket.addEventListener('close', () => {
      if (!stopped) timer = setTimeout(open, RECONNECT_MS);
    });
  };
  open();
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    socket?.close();
  };
};

export const isSyncStatusKey = (keys: readonly string[]): boolean => keys.includes(LIVE_KEY_SYNC_STATUS);

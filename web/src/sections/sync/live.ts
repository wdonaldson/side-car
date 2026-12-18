import { LIVE_KEY_SYNC_STATUS, LIVE_PATH, routes, type LiveMessage } from '@prdash/shared';
import { browserSession, type Session } from '../../ui/index.js';

/** Tells `listener` which keys the service says to read again; returns the way to stop listening. */
export type LiveSubscribe = (listener: (keys: readonly string[]) => void) => () => void;

const RECONNECT_MS = 3000;
/** Upgrades that fail in a row before asking the service whether the session is the reason. */
const FAILURES_BEFORE_PROBE = 2;

export interface BrowserLiveDeps {
  /** Which session this channel belongs to: a lost one stops it. Default: the page's own. */
  session?: Session;
  /** Opens the socket. Default: a WebSocket to the service that sent the page. */
  socket?: (url: string) => WebSocket;
  /** The status of `GET /api/v1/version`, which says a lost session where a failed upgrade cannot. Default: a real request. */
  versionStatus?: () => Promise<number>;
  reconnectMs?: number;
}

const realSocket = (url: string): WebSocket => new WebSocket(url);
const realVersionStatus = async (): Promise<number> => (await fetch(routes.version.path, { credentials: 'same-origin' })).status;

/**
 * The browser's end of the live channel (ADR-0008): a WebSocket to the service that sent the page, which cookie-authenticates the
 * upgrade like any request. It names data to read again, never the data. A dropped socket is opened again after a few seconds;
 * the chip also reads on its own timer, so a service that is not there yet costs nothing but that timer.
 *
 * It stops, for good, when the session is lost (AC-F18-8.14): on the session's own word, and when two upgrades fail in a row and
 * `GET /version` answers 401 (a browser does not say why an upgrade failed). A service that is down, or any other answer, keeps the retry.
 */
export function createBrowserLive(deps: BrowserLiveDeps = {}): LiveSubscribe {
  const { session = browserSession, socket: openSocket = realSocket, versionStatus = realVersionStatus, reconnectMs = RECONNECT_MS } = deps;
  return (listener) => {
    if (typeof WebSocket === 'undefined' && deps.socket === undefined) return () => undefined;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let failures = 0;
    const stop = (): void => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      socket?.close();
    };
    const open = (): void => {
      const scheme = typeof location !== 'undefined' && location.protocol === 'https:' ? 'wss' : 'ws';
      const next = openSocket(`${scheme}://${location.host}${LIVE_PATH}`);
      socket = next;
      next.addEventListener('open', () => {
        failures = 0;
      });
      next.addEventListener('message', (e) => {
        let message: Partial<LiveMessage>;
        try {
          message = JSON.parse(String((e as MessageEvent).data)) as Partial<LiveMessage>;
        } catch {
          return;
        }
        if (message.type === 'invalidate' && Array.isArray(message.keys)) listener(message.keys.filter((k): k is string => typeof k === 'string'));
      });
      next.addEventListener('close', () => {
        if (stopped) return;
        failures += 1;
        const again = (): void => {
          if (!stopped) timer = setTimeout(open, reconnectMs);
        };
        if (failures < FAILURES_BEFORE_PROBE) return again();
        void versionStatus().then(
          (status) => (status === 401 ? session.lose() : again()),
          () => again(),
        );
      });
    };
    const off = session.subscribe(stop);
    if (!stopped) open();
    return () => {
      off();
      stop();
    };
  };
}

export const browserLive: LiveSubscribe = createBrowserLive();

export const isSyncStatusKey = (keys: readonly string[]): boolean => keys.includes(LIVE_KEY_SYNC_STATUS);

import { createContext, useContext, useSyncExternalStore } from 'react';

// Whether this page is still signed in to the service (F18 T041, #678, AC-F18-8.14). The shared client says so on the first 401; the shell
// shows one message, the live channel stops, and a panel's own error stays quiet so the message does not stack with one per panel.

export interface Session {
  /** True once any call answered 401. It never goes back: the page has to be opened again with `prdash open`. */
  lost(): boolean;
  /** Says the session is lost. Telling it again changes nothing and tells nobody twice. */
  lose(): void;
  /** Calls `listener` when the session is lost, or at once if it already is; returns the way to stop listening. */
  subscribe(listener: () => void): () => void;
}

export function createSession(): Session {
  let lost = false;
  const listeners = new Set<() => void>();
  return {
    lost: () => lost,
    lose: () => {
      if (lost) return;
      lost = true;
      for (const l of [...listeners]) l();
    },
    subscribe: (listener) => {
      if (lost) {
        listener();
        return () => undefined;
      }
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The page's own session: the live channel and the shell share it. */
export const browserSession: Session = createSession();

/** Which session the screens below read; the shell provides its own, so a test can lose one without touching the page's. */
export const SessionContext = createContext<Session>(browserSession);

/** True when this page is no longer signed in. */
export function useSessionLost(): boolean {
  const session = useContext(SessionContext);
  return useSyncExternalStore(session.subscribe, session.lost);
}

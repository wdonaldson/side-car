import { useCallback, useEffect, useState } from 'react';
import { ApiError, LIVE_KEY_PULL_REQUESTS, LIVE_KEY_SYNC_STATUS, type ApiClient } from '@prdash/shared';
import type { DataStateRead } from './no-data.js';

/** Tells `listener` which keys the service says to read again; returns the way to stop. The composition root passes the live channel's. */
export type DataStateLive = (listener: (keys: readonly string[]) => void) => () => void;

/**
 * The server's answer to "why might this be empty?" (`GET /data-state`), for one screen. Loading until the first answer, a failure with a
 * message when the first read fails, and re-read when the service says the sync status or the cached pull requests changed, so the first
 * sync's progress moves without polling. A re-read that fails keeps the last answer: the screen does not flip to an error because of a blip.
 */
export function useDataState(api: ApiClient, live?: DataStateLive): { read: DataStateRead; retry: () => void } {
  const [read, setRead] = useState<DataStateRead>({ state: 'loading' });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let current = true;
    api.dataState().then(
      (data) => current && setRead({ state: 'ready', data }),
      (e: unknown) => current && setRead((was) => (was.state === 'ready' ? was : { state: 'failed', message: e instanceof ApiError ? e.message : 'The service did not answer.' })),
    );
    return () => {
      current = false;
    };
  }, [api, tick]);

  useEffect(() => live?.((keys) => {
    if (keys.includes(LIVE_KEY_SYNC_STATUS) || keys.includes(LIVE_KEY_PULL_REQUESTS)) setTick((n) => n + 1);
  }), [live]);

  const retry = useCallback(() => {
    setRead({ state: 'loading' });
    setTick((n) => n + 1);
  }, []);
  return { read, retry };
}

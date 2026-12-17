import { useCallback, useEffect, useState } from 'react';
import type { SyncSourceStatus } from '@prdash/shared';
import { SyncNotice } from '../../ui/index.js';
import { browserLive, isSyncStatusKey, type LiveSubscribe } from './live.js';
import { noticeFor } from './notice-state.js';
import type { SyncApi } from './SyncChip.js';

export interface SyncBannerProps {
  api: SyncApi;
  /** Where "read again" comes from. Default: the service's live channel. */
  live?: LiveSubscribe;
  now?: () => number;
  /** How often the status is read as a fallback, in ms. Default 30 s. */
  refreshMs?: number;
  /** Whether the browser has a network. Default: the browser's own answer, followed as it changes. */
  online?: boolean;
  /** Sign in again after a credential expired: takes the user to where the credential is set. */
  onReconnect?: () => void;
}

const browserOnline = (): boolean => typeof navigator === 'undefined' || navigator.onLine;

/**
 * The sync notice above every list and panel (F18 T016, AC-F18-3.3 and 3.8): what is wrong with a source (failed, rate
 * limited, credential expired, partly synced, offline) and what to do, as words. It sits beside the screen and never in
 * place of it, so what is cached stays readable. It says nothing while all is well. Retry runs a poll now, which never
 * posts anything to a platform.
 */
export function SyncBanner({ api, live = browserLive, now = Date.now, refreshMs = 30_000, online, onReconnect }: SyncBannerProps) {
  const [sources, setSources] = useState<readonly SyncSourceStatus[]>([]);
  const [tick, setTick] = useState(() => now());
  const [network, setNetwork] = useState(browserOnline);
  const read = useCallback(async () => {
    try {
      setSources((await api.syncStatus()).sources);
      setTick(now());
    } catch {
      // Keep what is shown: one failed read does not make a banner appear or vanish.
    }
  }, [api, now]);

  useEffect(() => {
    void read();
    const off = live((keys) => {
      if (isSyncStatusKey(keys)) void read();
    });
    const timer = setInterval(() => void read(), refreshMs);
    return () => {
      off();
      clearInterval(timer);
    };
  }, [read, live, refreshMs]);

  useEffect(() => {
    const up = (): void => setNetwork(true);
    const down = (): void => setNetwork(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  const view = noticeFor(sources, tick, online ?? network);
  if (view === undefined) return null;
  const retry = (): void => {
    void api.syncNow({}).then(read, () => undefined);
  };
  return <SyncNotice {...view} onRetry={retry} {...(onReconnect === undefined ? {} : { onReconnect })} />;
}

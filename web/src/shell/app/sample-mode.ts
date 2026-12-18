import { useCallback, useEffect, useMemo, useState } from 'react';
import { createApiClient, type ApiClient } from '@prdash/shared';

/**
 * Sample data in the browser (F18 story 8, ADR-0024, D18). With no source connected the user can try the app on made-up pull
 * requests the service serves read-only under `/sample`. The choice lives in this tab's session storage: not in the address, so a
 * copied link never opens in sample data; it survives a reload and goes with the tab. Data screens get the sample client while it
 * is on; Settings, About, Sources and Credentials always get the real one, so the two never meet on a screen.
 */
export const SAMPLE_KEY = 'prdash.sample';
/** The service answers sample reads under this prefix (`/sample/api/v1/queue`); the client is the real one with this base URL. */
export const SAMPLE_BASE = '/sample';
/** What a link to a platform becomes in sample data: these hosts are made up, so a link to one goes nowhere. */
export const SAMPLE_HOST = /(^|\.)sample\.invalid$/;

export type SampleStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const sessionStore = (): SampleStore | null => {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

export function readSample(store: SampleStore | null): boolean {
  try {
    return store?.getItem(SAMPLE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeSample(store: SampleStore | null, on: boolean): void {
  try {
    if (on) store?.setItem(SAMPLE_KEY, '1');
    else store?.removeItem(SAMPLE_KEY);
  } catch {
    // Storage may be blocked; the choice then lasts for this visit only (the hook's own state).
  }
}

/** The sample client: the real client with the sample base URL, which leaves sample data when the service says a source now exists. */
export function createSampleClient(onEnded: () => void, onUnauthorized?: () => void): ApiClient {
  return createApiClient({
    baseUrl: SAMPLE_BASE,
    ...(onUnauthorized === undefined ? {} : { onUnauthorized }),
    fetch: async (input, init) => {
      const res = await globalThis.fetch(input, init);
      if (res.status === 409) {
        const body = (await res.clone().json().catch(() => null)) as { error?: string } | null;
        if (body?.error === 'sample-ended') onEnded();
      }
      return res;
    },
  });
}

export interface SampleControl {
  readonly on: boolean;
  enter(): void;
  leave(): void;
}

export interface SampleModeOptions {
  store?: SampleStore | null;
  /** The client for sample reads (tests pass a fake). Default: `createSampleClient`. */
  sampleApi?: ApiClient;
  /** How often, while sample data is on, the real sources are read to see whether one was connected. Default 5 s. */
  pollMs?: number;
  /** Told when a sample read answers 401: the page is signed out (AC-F18-8.14), as for the real client. */
  onUnauthorized?: () => void;
}

/**
 * The tab's sample-data state and the client the data screens read from. While it is on, the real list of sources is read now and then
 * (and when the tab is shown again): a connected source, here or in another tab, ends sample data (AC-F18-8.12).
 */
export function useSampleMode(real: ApiClient, options: SampleModeOptions = {}): SampleControl & { dataApi: ApiClient } {
  const store = options.store === undefined ? sessionStore() : options.store;
  const [on, setOn] = useState(() => readSample(store));
  const enter = useCallback(() => {
    writeSample(store, true);
    setOn(true);
  }, [store]);
  const leave = useCallback(() => {
    writeSample(store, false);
    setOn(false);
  }, [store]);
  const sampleApi = useMemo(() => options.sampleApi ?? createSampleClient(leave, options.onUnauthorized), [options.sampleApi, options.onUnauthorized, leave]);

  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    const check = (): void => {
      Promise.resolve()
        .then(() => real.sources())
        .then((r) => {
          if (alive && r.sources.length > 0) leave();
        })
        .catch(() => undefined); // an unread list says nothing: sample data goes on until the service says a source exists
    };
    check();
    const timer = setInterval(check, options.pollMs ?? 5000);
    const shown = (): void => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', shown);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [on, real, leave, options.pollMs]);

  return { on, enter, leave, dataApi: on ? sampleApi : real };
}

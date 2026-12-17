import { useEffect, useState } from 'react';
import { ApiError } from '@prdash/shared';

export type Load<T> = { state: 'loading' } | { state: 'ready'; data: T } | { state: 'failed'; message: string; code: string; status: number };

/** Loads on mount and whenever `deps` change, keeping the last answer on screen while the next one loads; `retry` asks again. */
export function useLoad<T>(load: () => Promise<T>, deps: readonly unknown[]): [Load<T>, () => void] {
  const [state, setState] = useState<Load<T>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setState((s) => (s.state === 'ready' ? s : { state: 'loading' }));
    load().then(
      (data) => current && setState({ state: 'ready', data }),
      (e: unknown) => current && setState({ state: 'failed', status: e instanceof ApiError ? e.status : 0, code: e instanceof ApiError ? e.code : 'error', message: e instanceof ApiError ? e.message : 'The service did not answer.' }),
    );
    return () => {
      current = false;
    };
    // `load` is rebuilt every render; the caller names what it depends on.
  }, [...deps, attempt]);
  return [state, () => setAttempt((n) => n + 1)];
}

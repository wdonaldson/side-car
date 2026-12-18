import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@prdash/shared';

export type Load<T> = { state: 'loading' } | { state: 'ready'; data: T } | { state: 'failed'; message: string; code: string; status: number };

/**
 * Loads on mount and whenever `deps` change, keeping the last answer on screen while the next one loads; `retry` asks again.
 * `refresh` asks again quietly (the service says something changed): the answer on screen stays until the new one is there, and if
 * the new read fails it stays for good, because nothing the user did went wrong and the next change reads again.
 */
export function useLoad<T>(load: () => Promise<T>, deps: readonly unknown[]): [Load<T>, () => void, () => void] {
  const [state, setState] = useState<Load<T>>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const quiet = useRef(false);
  useEffect(() => {
    let current = true;
    const keep = quiet.current;
    quiet.current = false;
    setState((s) => (s.state === 'ready' ? s : { state: 'loading' }));
    load().then(
      (data) => current && setState({ state: 'ready', data }),
      (e: unknown) =>
        current &&
        setState((s) =>
          keep && s.state === 'ready'
            ? s
            : { state: 'failed', status: e instanceof ApiError ? e.status : 0, code: e instanceof ApiError ? e.code : 'error', message: e instanceof ApiError ? e.message : 'The service did not answer.' },
        ),
    );
    return () => {
      current = false;
    };
    // `load` is rebuilt every render; the caller names what it depends on.
  }, [...deps, attempt]);
  return [
    state,
    () => setAttempt((n) => n + 1),
    () => {
      quiet.current = true;
      setAttempt((n) => n + 1);
    },
  ];
}

import { useCallback, useEffect, useState } from 'react';
import type { ApiClient, ScreenPlace } from '@prdash/shared';
import { HistoryScreen } from './HistoryScreen.js';
import './history.css';

// A stand-in for the shell, for this section's tests and stories only (a web section may not import the shell, ADR-0007).
// It does what the shell does for a registered screen: draws the title, keeps the place in the address (`#tab=history&...`),
// and gives the screen `go`, `replace`, `back` and `backTo`. The shell's own run of the registration is in e2e/activity.

export function parseHash(hash: string): ScreenPlace {
  const query = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const params: Record<string, string> = {};
  for (const [k, v] of query) if (k !== 'tab' && v !== '') params[k] = v;
  return { tab: query.get('tab') ?? 'history', params };
}

export function formatHash(place: ScreenPlace): string {
  const query = new URLSearchParams({ tab: place.tab });
  for (const [k, v] of Object.entries(place.params)) if (v !== '') query.set(k, v);
  return `#${query.toString()}`;
}

const cameFromHistory = (): boolean => (window.history.state as { from?: string } | null)?.from === 'History';

export function HistoryHarness({ api }: { api: ApiClient }) {
  const [place, setPlace] = useState(() => parseHash(window.location.hash));
  const [, bump] = useState(0);
  useEffect(() => {
    const onPop = () => {
      setPlace(parseHash(window.location.hash));
      bump((n) => n + 1);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = useCallback((next: ScreenPlace) => {
    window.history.pushState({ from: 'History' }, '', formatHash(next));
    setPlace(next);
  }, []);
  const replace = useCallback((next: ScreenPlace) => {
    window.history.replaceState(window.history.state, '', formatHash(next));
    setPlace(next);
  }, []);
  const back = useCallback(() => window.history.back(), []);
  return (
    <section className="history-frame">
      <h1 className="history-frame__title" tabIndex={-1}>
        History
      </h1>
      <HistoryScreen api={api} place={place} go={go} replace={replace} back={back} backTo={cameFromHistory() ? 'History' : null} />
    </section>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Place } from './routes.js';

/** How long typing in the search pauses before the queue lists the matches. */
const SEARCH_DELAY_MS = 200;

/** The search box: its text follows the place, and typing on the Full queue lists the matches as you go (AC-F02-4.1). */
export function useQueueSearch(place: Place, go: (next: Place, opts?: { replace?: boolean }) => void) {
  const [searchText, setSearchText] = useState(place.params['q'] ?? '');
  // The search box shows the search of the place: it follows Back, Forward and a copied link.
  useEffect(() => {
    const q = place.tab === 'queue' ? (place.params['q'] ?? '') : '';
    // Text the user is typing (a trailing space, say) is not overwritten by the same search read back from the address.
    setSearchText((typed) => (typed.trim() === q ? typed : q));
  }, [place]);

  // On the Full queue, typing lists the matches as you go (AC-F02-4.1); on any other screen the search waits for Enter.
  const liveSearch = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(liveSearch.current), []);
  const searchQueue = useCallback(
    (text: string, now: boolean) => {
      clearTimeout(liveSearch.current);
      const q = text.trim();
      const run = (): void => {
        const { sel: _selection, q: _was, ...rest } = place.params;
        void _selection;
        void _was;
        if (q === (place.params['q'] ?? '')) return;
        go({ tab: 'queue', params: q === '' ? rest : { ...rest, q } }, { replace: true });
      };
      if (now) run();
      else liveSearch.current = setTimeout(run, SEARCH_DELAY_MS);
    },
    [place, go],
  );
  const typeSearch = useCallback(
    (text: string) => {
      setSearchText(text);
      if (place.tab === 'queue') searchQueue(text, false);
    },
    [place.tab, searchQueue],
  );
  return { searchText, setSearchText, searchQueue, typeSearch };
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { FOCUS, formatPlace, parsePlace, placeLabel, samePlace, type Place } from './routes.js';

/** What the app keeps in each history entry: where the user came from (for "← Back to ..."), and the scroll position. */
interface NavState {
  readonly prdash: 1;
  readonly from?: { readonly label: string };
  readonly scroll?: number;
  /** The scroll of the panes inside the screen (the queue's list, its details), by their `data-scroll-key`. */
  readonly panes?: Readonly<Record<string, number>>;
}

/** The scroll position of every pane in the screen that names itself with `data-scroll-key` (a screen of side-by-side panes scrolls each one). */
const readPanes = (root: HTMLElement | null): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const el of root?.querySelectorAll<HTMLElement>('[data-scroll-key]') ?? []) {
    const key = el.dataset['scrollKey'];
    if (key !== undefined && el.scrollTop > 0) out[key] = el.scrollTop;
  }
  return out;
};

const readState = (): NavState | null => {
  const s: unknown = window.history.state;
  return typeof s === 'object' && s !== null && (s as { prdash?: unknown }).prdash === 1 ? (s as NavState) : null;
};

export interface Route {
  place: Place;
  /** The place the user came from inside the app, when there is one to go back to. */
  backTo: string | null;
  /** Count of navigations so far; a screen uses a change to take focus. */
  moves: number;
  /** Go to a place: a new history entry (or replace the current one). The scroll of the place left is kept. */
  go(place: Place, options?: { replace?: boolean }): void;
  /** "← Back": the previous history entry when the user came from inside the app, else Focus. */
  back(): void;
}

const SAVE_SCROLL_MS = 120;

/**
 * Navigation through the history API (AC-F18-4.1, 4.2): the address always shows the place, every move is a history
 * entry, browser Back and Forward walk them, a reload reopens the place, and each entry remembers its scroll.
 * `scroller` is the element that scrolls the screen.
 */
export function useRoute(scroller: RefObject<HTMLElement | null>): Route {
  const [place, setPlace] = useState<Place>(() => parsePlace(window.location.hash));
  const [nav, setNav] = useState<NavState | null>(readState);
  const [moves, setMoves] = useState(0);
  const restore = useRef(false);
  // A scroll position being given back: kept until the screen has grown tall enough to hold it (About loads its details).
  const pending = useRef<{ top: number; panes: Readonly<Record<string, number>>; until: number } | null>(null);

  // The first address is made canonical (an empty one becomes `#tab=focus`) without adding an entry.
  useEffect(() => {
    const canonical = formatPlace(parsePlace(window.location.hash));
    if (window.location.hash !== canonical) window.history.replaceState(readState() ?? { prdash: 1 }, '', canonical);
    // Once, on load.
  }, []);

  useEffect(() => {
    const onPop = () => {
      restore.current = true;
      setPlace(parsePlace(window.location.hash));
      setNav(readState());
      setMoves((n) => n + 1);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Each entry keeps the scroll position the user left it at, so Back and Forward return to it.
  useEffect(() => {
    const el = scroller.current;
    if (el === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => window.history.replaceState({ ...(readState() ?? { prdash: 1 }), scroll: el.scrollTop, panes: readPanes(el) }, '');
    const onScroll = () => {
      if (pending.current !== null && Date.now() <= pending.current.until) return; // our own restore, not the user's scroll
      pending.current = null;
      clearTimeout(timer);
      timer = setTimeout(save, SAVE_SCROLL_MS);
    };
    // The user takes over: stop giving the old position back.
    const release = () => {
      pending.current = null;
    };
    // Content that arrives after the screen is shown (About's details) makes room for the position.
    const observer = new MutationObserver(() => {
      const want = pending.current;
      if (want === null) return;
      if (Date.now() > want.until) {
        pending.current = null;
        return;
      }
      requestAnimationFrame(() => {
        el.scrollTop = want.top;
        let done = Math.abs(el.scrollTop - want.top) < 2;
        // The panes fill in after the screen shows (the queue's rows arrive from the service): each is set once it is tall enough.
        for (const pane of el.querySelectorAll<HTMLElement>('[data-scroll-key]')) {
          const wanted = want.panes[pane.dataset['scrollKey'] ?? ''];
          if (wanted === undefined) continue;
          pane.scrollTop = wanted;
          if (Math.abs(pane.scrollTop - wanted) >= 2) done = false;
        }
        if (done) pending.current = null;
      });
    });
    observer.observe(el, { childList: true, subtree: true });
    el.addEventListener('scroll', onScroll, { passive: true, capture: true });
    for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) el.addEventListener(type, release, { passive: true });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      el.removeEventListener('scroll', onScroll, { capture: true });
      for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) el.removeEventListener(type, release);
    };
  }, [scroller]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el === null || moves === 0) return;
    const saved = restore.current ? readState() : null;
    const top = saved?.scroll ?? 0;
    const panes = saved?.panes ?? {};
    pending.current = top > 0 || Object.keys(panes).length > 0 ? { top, panes, until: Date.now() + 2000 } : null;
    el.scrollTop = top;
    // A new screen's panes start at the top by themselves; only a restore gives positions back.
    if (saved !== null) for (const pane of el.querySelectorAll<HTMLElement>('[data-scroll-key]')) pane.scrollTop = panes[pane.dataset['scrollKey'] ?? ''] ?? 0;
    restore.current = false;
  }, [moves, scroller]);

  const go = useCallback(
    (next: Place, options: { replace?: boolean } = {}) => {
      if (samePlace(next, place)) return;
      const el = scroller.current;
      const here = { ...(readState() ?? { prdash: 1 }), scroll: el?.scrollTop ?? 0, panes: readPanes(el) } as NavState;
      window.history.replaceState(here, '');
      const state: NavState = options.replace === true ? { prdash: 1, ...(here.from === undefined ? {} : { from: here.from }) } : { prdash: 1, from: { label: placeLabel(place) } };
      if (options.replace === true) window.history.replaceState(state, '', formatPlace(next));
      else window.history.pushState(state, '', formatPlace(next));
      restore.current = false;
      setPlace(next);
      setNav(state);
      // A change inside the screen (a filter, a selection beside the list) is not a move to a new screen: focus and scroll stay.
      if (next.tab !== place.tab || options.replace !== true) setMoves((n) => n + 1);
    },
    [place, scroller],
  );

  const back = useCallback(() => {
    if (nav?.from !== undefined) window.history.back();
    else go(FOCUS, { replace: true });
  }, [nav, go]);

  return { place, backTo: nav?.from?.label ?? null, moves, go, back };
}

import { useCallback, useEffect, type RefObject } from 'react';
import { clearSelection, currentSelection, topEscLayer, warnSelection } from './esc-layers.js';
import { describeTarget, keyAction } from './keys.js';
import { HAS_BACK, type Place } from './routes.js';

export interface ShellKeysDeps {
  place: Place;
  search: RefObject<HTMLInputElement | null>;
  keysOpen: boolean;
  openKeys: () => void;
  say: (text: string) => void;
  clearSearchText: () => void;
  searchQueue: (text: string, now: boolean) => void;
  back: () => void;
}

/** The keyboard basics (`/` for search, `?` for the keys, Esc down its ladder, Back): one listener on the window, after the document. */
export function useShellKeys({ place, search, keysOpen, openKeys, say, clearSearchText, searchQueue, back }: ShellKeysDeps): void {
  const canGoBack = HAS_BACK.includes(place.tab);
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      const action = keyAction(e, {
        target: describeTarget(e.target),
        layerOpen: keysOpen,
        canGoBack,
        searchHasText: (search.current?.value ?? '') !== '',
        composerOpen: topEscLayer() !== undefined,
        selection: currentSelection(),
      });
      if (action === null) return;
      e.preventDefault();
      if (action === 'layer') topEscLayer()?.onEscape();
      else if (action === 'warn-selection') {
        warnSelection();
        say(`${currentSelection().count} selected. Press Esc again to clear the selection.`);
      } else if (action === 'clear-selection') {
        clearSelection();
        say('Selection cleared.');
      } else if (action === 'focus-search') search.current?.focus();
      else if (action === 'shortcuts') openKeys();
      else if (action === 'clear-search') {
        clearSearchText();
        if (place.tab === 'queue') searchQueue('', true);
      }
      else if (action === 'blur') (document.activeElement as HTMLElement | null)?.blur();
      else back();
    },
    [keysOpen, canGoBack, back, place.tab, searchQueue, search, say, openKeys, clearSearchText],
  );
  // On the window, after the document: a menu or sheet that handled Esc has already said so (defaultPrevented).
  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey]);
}

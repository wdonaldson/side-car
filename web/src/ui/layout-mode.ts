import { createContext, useContext, useSyncExternalStore } from 'react';

/** Phone, tablet and desktop layouts (F18): one pane, a drawer for the third pane, three panes. */
export type LayoutMode = 'narrow' | 'medium' | 'wide';

/** Mirrors `--bp-medium` and `--bp-wide` in theme/tokens.css; `tokens-sync.test.ts` keeps them equal. */
export const BREAKPOINTS = { medium: 768, wide: 1280 } as const;

export function layoutMode(width: number): LayoutMode {
  if (width >= BREAKPOINTS.wide) return 'wide';
  if (width >= BREAKPOINTS.medium) return 'medium';
  return 'narrow';
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}
const snapshot = (): LayoutMode => layoutMode(window.innerWidth);
const serverSnapshot = (): LayoutMode => 'wide';

/** The mode the page is in now, following the window as it resizes. */
export function useWindowLayoutMode(): LayoutMode {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

/** Lets AppFrame (or a story or test) pin the mode for everything inside it. */
export const LayoutModeContext = createContext<LayoutMode | null>(null);

/** The mode from the nearest AppFrame or provider, else from the window. */
export function useLayoutMode(): LayoutMode {
  const pinned = useContext(LayoutModeContext);
  const fromWindow = useWindowLayoutMode();
  return pinned ?? fromWindow;
}

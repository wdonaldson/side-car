import { useContext, useEffect, useRef, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { LayoutModeContext, useWindowLayoutMode, type LayoutMode } from '../ui/index.js';
import { manageTabOrder } from '../ui/index.js';
import './AppFrame.css';

export interface AppFrameProps {
  /** Content of the top bar (logo, tabs, search, status, settings). The frame lays it out and styles the bar. */
  topBar: ReactNode;
  /** The screen. A SplitView placed directly inside fills the area. */
  children: ReactNode;
  /** A notice above the screen, outside its scroll area (what the sync is doing or what is wrong). It renders nothing when it has nothing to say. */
  notice?: ReactNode;
  /** A line below the screen (keyboard hints). Not for the phone's navigation: use `bottomBar`. */
  footer?: ReactNode;
  /** A bar below the screen (phone navigation). It stays in view while the screen scrolls. */
  bottomBar?: ReactNode;
  /** The `<main>` element, for a caller that needs its scroll position (navigation keeps it per history entry). */
  mainRef?: RefObject<HTMLElement | null>;
  /** Pins the layout mode for everything inside (stories and tests); by default an outer pin, else the window. */
  mode?: LayoutMode;
}

/** The frame every screen sits in: a top bar slot and the main area, with a skip link and the layout mode. */
export function AppFrame({ topBar, children, notice, footer, bottomBar, mainRef, mode }: AppFrameProps) {
  const windowMode = useWindowLayoutMode();
  const outer = useContext(LayoutModeContext);
  const current = mode ?? outer ?? windowMode;
  const own = useRef<HTMLElement>(null);
  const main = mainRef ?? own;
  // Safari's own Tab skips links and buttons; an explicit tab stop on each makes the reading order reachable there too.
  useEffect(() => manageTabOrder(document.body), []);
  // Not an in-page hash link: the hash belongs to the app's own navigation (F18).
  const skip = (e: MouseEvent) => {
    e.preventDefault();
    main.current?.focus();
  };
  return (
    <LayoutModeContext.Provider value={current}>
      <div className="app-frame" data-mode={current}>
        <a className="app-skip" href="#app-main" onClick={skip}>
          Skip to content
        </a>
        <header className="app-top">{topBar}</header>
        {notice === undefined ? null : <div className="app-notice">{notice}</div>}
        <main className="app-main" id="app-main" tabIndex={-1} ref={main}>
          {children}
        </main>
        {footer === undefined ? null : <div className="app-foot-slot">{footer}</div>}
        {bottomBar === undefined ? null : <div className="app-bottom">{bottomBar}</div>}
      </div>
    </LayoutModeContext.Provider>
  );
}

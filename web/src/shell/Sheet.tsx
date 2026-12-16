import { useEffect, useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { trapTarget, focusableIn } from './focus.js';
import { useLayoutMode } from './layout-mode.js';
import './ui.css';
import './Sheet.css';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** The sheet's accessible name, shown in its header. */
  title: string;
  children: ReactNode;
  /** Buttons along the bottom edge. */
  footer?: ReactNode;
  /** The element that gets focus on open (a dialog's primary action). Default: the first tabbable element. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Whether a click on the dimmed area closes the sheet. Default true. */
  dismissOnScrim?: boolean;
}

let locks = 0;
function lockScroll(): () => void {
  locks += 1;
  document.documentElement.classList.add('ui-scroll-locked');
  return () => {
    locks -= 1;
    if (locks === 0) document.documentElement.classList.remove('ui-scroll-locked');
  };
}

/**
 * A modal sheet: a bottom sheet on phones, a side panel from the inline-end edge on tablets and desktops.
 * Focus moves in on open (to the first control in the body, else the Close button), Tab stays inside, Esc closes, and focus goes back to where it was.
 */
export function Sheet({ open, ...rest }: SheetProps) {
  return open ? <OpenSheet {...rest} /> : null;
}

function OpenSheet({ onClose, title, children, footer, initialFocus, dismissOnScrim = true }: Omit<SheetProps, 'open'>) {
  const mode = useLayoutMode();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  const opener = useRef<Element | null>(null);

  useLayoutEffect(() => {
    opener.current = document.activeElement;
    const el = panel.current;
    if (el !== null) {
      const body = el.querySelector<HTMLElement>('.sheet-body');
      (initialFocus?.current ?? (body === null ? undefined : focusableIn(body)[0]) ?? focusableIn(el)[0] ?? el).focus();
    }
    const unlock = lockScroll();
    return unlock;
    // Focus is placed once, when the sheet opens.
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = panel.current;
      if (el === null) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
      } else if (e.key === 'Tab') {
        const target = trapTarget(el, document.activeElement, e.shiftKey);
        if (target !== null) {
          e.preventDefault();
          target.focus();
        }
      }
    };
    // A pointer or script can still move focus out; bring it back.
    const onFocusIn = (e: FocusEvent) => {
      const el = panel.current;
      if (el !== null && e.target instanceof Node && !el.contains(e.target)) (focusableIn(el)[0] ?? el).focus();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocusIn);
      // After the focus guard is gone, or it would pull focus straight back into the closing sheet.
      const back = opener.current;
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, []);

  return createPortal(
    <div className="sheet-root" data-mode={mode}>
      <div className="sheet-scrim" onClick={dismissOnScrim ? () => close.current() : undefined} />
      <div className="sheet-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={panel}>
        <div className="sheet-head">
          <h2 className="sheet-title" id={titleId}>
            {title}
          </h2>
          <button type="button" className="ui-btn ui-btn--ghost" onClick={() => close.current()}>
            Close
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer === undefined ? null : <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

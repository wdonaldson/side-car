import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { focusableIn } from './focus.js';
import { tooltipPosition, type Placement } from './tooltip-position.js';
import { TOOLTIP } from './Tooltip.js';
import './ui.css';

/** What the trigger button must spread onto itself. */
export interface PopoverTriggerProps {
  ref: Ref<HTMLButtonElement>;
  onClick: () => void;
  'aria-expanded': boolean;
  'aria-haspopup': 'dialog' | 'menu';
  'aria-controls': string | undefined;
}

export interface PopoverProps {
  /** Renders the button that opens the panel; spread the props onto it. */
  trigger: (props: PopoverTriggerProps) => ReactElement;
  /** The panel's accessible name. */
  label: string;
  /** The panel content; a function receives `close`. */
  children: ReactNode | ((close: () => void) => ReactNode);
  /** `menu` for a list of actions (Menu uses it), `dialog` for anything else. */
  role?: 'dialog' | 'menu';
  placement?: Placement;
  /** Controlled open state (stories and tests). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * A non-modal panel anchored to its trigger: opens on click, moves focus in, closes on Esc (focus returns to the
 * trigger), on a click outside and when focus leaves. It is fixed-positioned and kept inside the viewport.
 */
export function Popover({ trigger, label, children, role = 'dialog', placement = 'bottom', open, onOpenChange }: PopoverProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [inner, setInner] = useState(false);
  const shown = open ?? inner;
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const set = useCallback(
    (next: boolean) => {
      if (open === undefined) setInner(next);
      onOpenChange?.(next);
    },
    [open, onOpenChange],
  );
  const close = useCallback(() => set(false), [set]);
  /** Closing from inside the panel (a chosen item, a Done button): focus goes back to the trigger. */
  const closeAndReturn = useCallback(() => {
    set(false);
    button.current?.focus();
  }, [set]);

  const place = useCallback(() => {
    const t = button.current;
    const p = panel.current;
    if (t === null || p === null) return;
    const r = t.getBoundingClientRect();
    const w = p.getBoundingClientRect();
    const next = tooltipPosition({
      trigger: { left: r.left, top: r.top, width: r.width, height: r.height },
      bubble: { width: w.width, height: w.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      placement,
      ...TOOLTIP,
    });
    setPos({ left: next.left, top: next.top });
  }, [placement]);

  useLayoutEffect(() => {
    if (!shown) {
      setPos(null);
      return;
    }
    place();
  }, [shown, place]);

  // Focus moves in once the panel is placed and visible: a hidden element cannot take focus.
  const placed = pos !== null;
  useLayoutEffect(() => {
    const p = panel.current;
    if (!shown || !placed || p === null) return;
    (p.querySelector<HTMLElement>('[role="menuitem"]') ?? focusableIn(p)[0] ?? p).focus();
  }, [shown, placed]);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        button.current?.focus();
        return;
      }
      if (e.key !== 'Tab') return;
      // The panel sits at the end of the page, so Tab is steered to keep the reading order: trigger, panel, then
      // whatever follows the trigger.
      const p = panel.current;
      const active = document.activeElement;
      if (p === null) return;
      const items = focusableIn(p);
      if (active === button.current && !e.shiftKey && role !== 'menu' && items[0] !== undefined) {
        e.preventDefault();
        items[0].focus();
      } else if (p.contains(active)) {
        const leaving = role === 'menu' || (e.shiftKey ? active === (items[0] ?? p) : active === (items[items.length - 1] ?? p));
        if (!leaving) return;
        close();
        button.current?.focus(); // the browser then moves on from the trigger
        if (e.shiftKey) e.preventDefault();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) close();
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [shown, close, place, role]);

  return (
    <>
      {trigger({
        ref: button,
        onClick: () => set(!shown),
        'aria-expanded': shown,
        'aria-haspopup': role,
        'aria-controls': shown ? id : undefined,
      })}
      {shown
        ? createPortal(
            <div
              className="ui-popover"
              id={id}
              role={role}
              aria-label={label}
              tabIndex={-1}
              ref={panel}
              style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos === null ? 'hidden' : 'visible' }}
            >
              {typeof children === 'function' ? children(closeAndReturn) : children}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

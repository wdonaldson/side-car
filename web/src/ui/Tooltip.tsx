import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { tooltipPosition, type Placement } from './tooltip-position.js';
import './ui.css';

/** Mirror `--tooltip-gap` and `--tooltip-margin` in theme/tokens.css (tokens-sync.test.ts keeps them equal). */
export const TOOLTIP = { gap: 8, margin: 8 } as const;

const CLOSE_DELAY_MS = 100;

export interface TooltipProps {
  content: ReactNode;
  /** The one element the tooltip describes. */
  children: ReactElement<HTMLAttributes<HTMLElement> & { tappable?: boolean }>;
  placement?: Placement;
  /**
   * For a child that is not a control (a Tag): makes it keyboard-focusable, and on touch a tap toggles the
   * tooltip as a popover. A button or link needs neither: it already takes focus and its tap does its own thing.
   */
  focusable?: boolean;
  /** Controlled open state (stories and tests). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * A tooltip: shown on hover and on keyboard focus, hidden on leave, blur or Esc, and hoverable so a pointer can
 * reach it (WCAG 1.4.13). The bubble is fixed-positioned and kept inside the viewport.
 */
export function Tooltip({ content, children, placement = 'top', focusable = false, open, onOpenChange }: TooltipProps) {
  const id = useId();
  const host = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastPointer = useRef<string>('mouse');
  const [inner, setInner] = useState(false);
  const shown = open ?? inner;
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const set = useCallback(
    (next: boolean) => {
      clearTimeout(timer.current);
      if (open === undefined) setInner(next);
      onOpenChange?.(next);
    },
    [open, onOpenChange],
  );
  const later = (next: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => set(next), CLOSE_DELAY_MS);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  // Any key press means the next focus is a keyboard one, even if the key was pressed elsewhere (Tab into the trigger).
  useEffect(() => {
    const keyboard = () => {
      lastPointer.current = 'keyboard';
    };
    document.addEventListener('keydown', keyboard, true);
    return () => document.removeEventListener('keydown', keyboard, true);
  }, []);

  const place = useCallback(() => {
    const h = host.current;
    const b = bubble.current;
    if (h === null || b === null) return;
    const r = h.getBoundingClientRect();
    const w = b.getBoundingClientRect();
    const p = tooltipPosition({
      trigger: { left: r.left, top: r.top, width: r.width, height: r.height },
      bubble: { width: w.width, height: w.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      placement,
      ...TOOLTIP,
    });
    setPos({ left: p.left, top: p.top });
  }, [placement]);

  useLayoutEffect(() => {
    if (!shown) {
      setPos(null);
      return;
    }
    place();
  }, [shown, place, content]);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') set(false);
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!host.current?.contains(t) && !bubble.current?.contains(t)) set(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [shown, set, place]);

  const child = cloneElement(children, {
    ...(shown ? { 'aria-describedby': id } : {}),
    ...(focusable ? { tabIndex: 0, tappable: true } : {}),
  });

  return (
    <span
      className="ui-tooltip-host"
      ref={host}
      onPointerDown={(e) => {
        lastPointer.current = e.pointerType;
      }}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') set(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'touch') later(false);
      }}
      // A touch focuses the element, then clicks it: the click toggles, so the focus must not also open it.
      onFocus={() => {
        if (lastPointer.current !== 'touch') set(true);
      }}
      onBlur={() => later(false)}
      onClick={() => {
        if (focusable && lastPointer.current === 'touch') set(!shown);
      }}
    >
      {child}
      {shown
        ? createPortal(
            <span
              className="ui-tooltip"
              role="tooltip"
              id={id}
              ref={bubble}
              data-placement={placement}
              style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos === null ? 'hidden' : 'visible' }}
              onPointerEnter={() => clearTimeout(timer.current)}
              onPointerLeave={() => later(false)}
            >
              {content}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}

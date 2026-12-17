import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { currentOpener, focusableIn } from './focus.js';
import { useLayoutMode } from './layout-mode.js';
import { clampWidths, keyGrowth, LIMITS, paneWidthFromPointer, type Direction, type Divider, type InFlow, type Widths } from './split-math.js';
import { browserStore, clearWidths, readWidths, writeWidths, type WidthStore } from './split-storage.js';
import './ui.css';
import './SplitView.css';

export type PaneName = 'left' | 'middle' | 'right';

export interface SplitViewProps {
  /** Names the layout; the user's pane widths are kept under it (`prdash.cols.<layoutId>`). */
  layoutId: string;
  left?: ReactNode;
  leftLabel?: string;
  middle: ReactNode;
  middleLabel: string;
  right?: ReactNode;
  rightLabel?: string;
  /** Narrow layouts show one pane at a time; the screen decides which (push navigation). Default: middle. */
  activePane?: PaneName;
  /** Medium layouts show the right pane as a drawer; the screen owns whether it is open. */
  drawerOpen?: boolean;
  onDrawerOpenChange?: (open: boolean) => void;
  /** Where widths are kept. Default: localStorage; null keeps them for this visit only. */
  storage?: WidthStore | null;
}

const ZERO: Widths = { left: 0, right: 0 };

function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const read = () => setWidth(Math.round(el.getBoundingClientRect().width));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/**
 * Two or three panes side by side (F18). Wide: draggable dividers, widths kept per layout, the middle pane never
 * below 360 px. Medium: the right pane is a drawer and only the left divider shows. Narrow: one pane at a time.
 */
export function SplitView(props: SplitViewProps) {
  const { layoutId, left, middle, right, activePane = 'middle', drawerOpen = false, onDrawerOpenChange } = props;
  const mode = useLayoutMode();
  const rootRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLElement>(null);
  const rightRef = useRef<HTMLElement>(null);
  const ids = { left: useId(), right: useId() };
  const store = props.storage === undefined ? browserStore() : props.storage;

  const hasLeft = left !== undefined;
  const hasRight = right !== undefined;
  const inFlow: InFlow = { left: hasLeft && mode !== 'narrow', right: hasRight && mode === 'wide' };
  const drawer = mode === 'medium' && hasRight;
  const layout = mode === 'narrow' ? 'one' : `${inFlow.left ? 'l' : ''}m${inFlow.right ? 'r' : ''}`;

  const [stored, setStored] = useState<Partial<Widths>>(() => readWidths(store, layoutId) ?? {});
  const storedRef = useRef(stored);
  const [measured, setMeasured] = useState<Widths>(ZERO);
  const [dragging, setDragging] = useState<Divider | null>(null);
  const total = useElementWidth(rootRef);

  const measure = useCallback((): Widths => {
    const w = (el: HTMLElement | null) => Math.round(el?.getBoundingClientRect().width ?? 0);
    return { left: w(leftRef.current), right: w(rightRef.current) };
  }, []);

  // aria-valuenow follows what the browser laid out, so it is right for the fluid defaults too.
  useLayoutEffect(() => {
    const next = measure();
    setMeasured((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  });

  const commit = useCallback(
    (next: Partial<Widths>, persist: boolean) => {
      storedRef.current = next;
      setStored(next);
      if (!persist) return;
      if (next.left === undefined && next.right === undefined) clearWidths(store, layoutId);
      else writeWidths(store, layoutId, next);
    },
    [store, layoutId],
  );

  // The user's widths, fitted to the room there is now (they are kept as set, so a wider window restores them).
  const fitted = (() => {
    if (total <= 0) return stored;
    const base: Widths = { left: stored.left ?? (measured.left || LIMITS.minLeft), right: stored.right ?? (measured.right || LIMITS.minRight) };
    const fit = clampWidths(total, base, inFlow);
    const out: Partial<Widths> = {};
    if (stored.left !== undefined && inFlow.left) out.left = fit.left;
    if (stored.right !== undefined && inFlow.right) out.right = fit.right;
    return out;
  })();

  const direction = (): Direction => (rootRef.current !== null && getComputedStyle(rootRef.current).direction === 'rtl' ? 'rtl' : 'ltr');
  const rootWidth = () => rootRef.current?.getBoundingClientRect().width ?? total;

  const drag = useRef<{ divider: Divider; start: Widths; rect: { left: number; right: number }; dir: Direction } | null>(null);

  const onPointerDown = (divider: Divider) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || rootRef.current === null) return;
    e.preventDefault(); // no text selection while dragging; this also stops the browser focusing the handle
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const r = rootRef.current.getBoundingClientRect();
    drag.current = { divider, start: measure(), rect: { left: r.left, right: r.right }, dir: direction() };
    setDragging(divider);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d === null) return;
    const width = paneWidthFromPointer(d.divider, e.clientX, d.rect, d.dir);
    const raw: Widths = d.divider === 'left' ? { left: width, right: d.start.right } : { left: d.start.left, right: width };
    const fit = clampWidths(d.rect.right - d.rect.left, raw, inFlow, d.divider);
    commit({ ...storedRef.current, [d.divider]: fit[d.divider] }, false);
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current === null) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    setDragging(null);
    commit(storedRef.current, true);
  };

  // Resets the one divider used and keeps the other pane's saved width (#608).
  const reset = (divider: Divider) => {
    const other = divider === 'left' ? 'right' : 'left';
    const kept = storedRef.current[other];
    commit(kept === undefined ? {} : { [other]: kept }, true);
  };

  const onKeyDown = (divider: Divider) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Home') {
      e.preventDefault();
      reset(divider);
      return;
    }
    const growth = keyGrowth(e.key, divider, direction(), e.shiftKey);
    if (growth === null) return;
    e.preventDefault();
    const now = measure();
    const raw: Widths = { ...now, [divider]: now[divider] + growth };
    const fit = clampWidths(rootWidth(), raw, inFlow, divider);
    commit({ ...storedRef.current, [divider]: fit[divider] }, true);
  };

  // The drawer: focus moves in when it opens and back to where it was when it closes.
  const opener = useRef<Element | null>(null);
  const drawerWasOpen = useRef(false);
  useEffect(() => {
    const open = drawer && drawerOpen;
    if (open && !drawerWasOpen.current) {
      opener.current = currentOpener();
      const pane = rightRef.current;
      if (pane !== null) (focusableIn(pane)[0] ?? pane).focus();
    } else if (!open && drawerWasOpen.current) {
      const back = opener.current;
      opener.current = null;
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    }
    drawerWasOpen.current = open;
  }, [drawer, drawerOpen]);

  const rightKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (drawer && drawerOpen && e.key === 'Escape') {
      e.stopPropagation();
      onDrawerOpenChange?.(false);
    }
  };

  const shown = (pane: PaneName): boolean => {
    if (mode !== 'narrow') return true;
    const wanted: PaneName = (activePane === 'left' && !hasLeft) || (activePane === 'right' && !hasRight) ? 'middle' : activePane;
    return wanted === pane;
  };

  const style: CSSProperties & Record<string, string | undefined> = {
    '--w-left': fitted.left === undefined ? undefined : `${fitted.left}px`,
    '--w-right': fitted.right === undefined ? undefined : `${fitted.right}px`,
  };

  const divider = (which: Divider, label: string, controls: string) => {
    const min = which === 'left' ? LIMITS.minLeft : LIMITS.minRight;
    const other = which === 'left' ? (inFlow.right ? measured.right : 0) : inFlow.left ? measured.left : 0;
    const max = Math.max(min, total - LIMITS.minMiddle - other);
    return (
      <div className="split-divider" key={`divider-${which}`}>
        <div
          className="split-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${label}`}
          aria-controls={controls}
          aria-valuenow={measured[which]}
          aria-valuemin={min}
          aria-valuemax={max}
          tabIndex={0}
          title="Drag to resize. Double-click or Home to reset this pane."
          data-divider={which}
          data-active={dragging === which ? '' : undefined}
          onPointerDown={onPointerDown(which)}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={() => reset(which)}
          onKeyDown={onKeyDown(which)}
        />
      </div>
    );
  };

  return (
    <div
      className="split-view"
      ref={rootRef}
      data-mode={mode}
      data-layout={layout}
      data-dragging={dragging ?? undefined}
      style={style}
    >
      {hasLeft ? (
        <section className="split-pane split-left" data-scroll-key="split-left" id={ids.left} ref={leftRef} aria-label={props.leftLabel} hidden={!shown('left')}>
          {left}
        </section>
      ) : null}
      {inFlow.left ? divider('left', props.leftLabel ?? 'the left pane', ids.left) : null}
      <section className="split-pane split-middle" data-scroll-key="split-middle" aria-label={props.middleLabel} hidden={!shown('middle')}>
        {middle}
      </section>
      {inFlow.right ? divider('right', props.rightLabel ?? 'the right pane', ids.right) : null}
      {hasRight ? (
        <>
          {drawer && drawerOpen ? <div className="split-scrim" onClick={() => onDrawerOpenChange?.(false)} /> : null}
          <aside
            className="split-pane split-right"
            data-scroll-key="split-right"
            id={ids.right}
            ref={rightRef}
            aria-label={props.rightLabel}
            hidden={!shown('right')}
            data-open={drawer ? String(drawerOpen) : undefined}
            inert={drawer && !drawerOpen}
            tabIndex={drawer ? -1 : undefined}
            onKeyDown={rightKeyDown}
          >
            {drawer ? (
              <div className="split-drawer-head">
                <button type="button" className="ui-btn" onClick={() => onDrawerOpenChange?.(false)}>
                  Close
                </button>
              </div>
            ) : null}
            {right}
          </aside>
        </>
      ) : null}
    </div>
  );
}

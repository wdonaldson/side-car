import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, IconButton } from './Button.js';
import './ui.css';

export interface ToastOptions {
  /** What was done, in the user's words: "Snoozed billing-api#412 for a day". */
  message: string;
  /** Puts the thing back as it was. The action it undoes has already happened. */
  onUndo: () => void;
  undoLabel?: string;
  /** How long it stays. Default 6 seconds (AC-F18-3.6). */
  durationMs?: number;
}

export interface Toasts {
  /** Shows the toast, replacing any that is showing: one at a time. */
  show: (options: ToastOptions) => void;
  dismiss: () => void;
}

export const TOAST_MS = 6000;

const ToastContext = createContext<Toasts | null>(null);

/** The toasts of the app. A reversible action calls `show`; an irreversible one confirms first (`ConfirmDialog`). */
export function useToast(): Toasts {
  const ctx = useContext(ToastContext);
  if (ctx === null) throw new Error('useToast needs a ToastProvider above it.');
  return ctx;
}

interface Showing extends ToastOptions {
  id: number;
}

/**
 * Undo for reversible actions (F18 D9, AC-F18-3.6): a toast for 6 seconds, paused while it has focus or the pointer,
 * announced politely, dismissed by Esc, one at a time. The live region is always in the page so a screen reader
 * announces what appears in it.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [showing, setShowing] = useState<Showing | null>(null);
  const [pointer, setPointer] = useState(false);
  const [focus, setFocus] = useState(false);
  const next = useRef(0);
  const remaining = useRef(TOAST_MS);
  const clockFor = useRef<number | undefined>(undefined);

  const dismiss = useCallback(() => {
    setShowing(null);
    setPointer(false);
    setFocus(false);
  }, []);

  const show = useCallback((options: ToastOptions) => {
    next.current += 1;
    setPointer(false);
    setFocus(false);
    setShowing({ ...options, id: next.current });
  }, []);

  const paused = pointer || focus;
  const id = showing?.id;
  const duration = showing?.durationMs ?? TOAST_MS;
  // The clock runs only while nothing holds the toast; what is left is kept across a pause. A new toast starts afresh
  // (the old toast's cleanup has run by now, so it cannot take time off the new one).
  useEffect(() => {
    if (id === undefined || paused) return undefined;
    if (clockFor.current !== id) {
      clockFor.current = id;
      remaining.current = duration;
    }
    const started = Date.now();
    const timer = setTimeout(dismiss, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [id, paused, duration, dismiss]);

  // Esc dismisses the toast unless a dialog is open: the dialog's own Esc comes first.
  useEffect(() => {
    if (id === undefined) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal="true"]') !== null) return;
      e.preventDefault();
      dismiss();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [id, dismiss]);

  const api = useMemo<Toasts>(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="ui-toast-region" aria-live="polite" aria-atomic="true" data-testid="toast-region">
        {showing === null ? null : (
          <div
            className="ui-toast"
            key={showing.id}
            onPointerEnter={() => setPointer(true)}
            onPointerLeave={() => setPointer(false)}
            onFocus={() => setFocus(true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false);
            }}
          >
            <span className="ui-toast__message">{showing.message}</span>
            <Button
              variant="primary"
              onClick={() => {
                showing.onUndo();
                dismiss();
              }}
            >
              {showing.undoLabel ?? 'Undo'}
            </Button>
            <IconButton icon="close" label="Dismiss" onClick={dismiss} />
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

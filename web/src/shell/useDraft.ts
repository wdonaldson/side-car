import { useCallback, useEffect, useRef, useState } from 'react';
import { useEscLayer } from './app/esc-layers.js';

/**
 * A comment being typed (F18 D8, AC-F18-2.4 and AC-F18-1.2). The text is kept in memory under the place and the
 * anchor it belongs to, so leaving a review for Repo settings and coming Back gives it back. It is never written to
 * browser storage and never sent anywhere: a draft is local and short-lived, and nothing leaves without a click
 * (ADR-0004). F06 and F07 give the composers; they use this hook so every composer follows the same Esc rule.
 */
const drafts = new Map<string, string>();

/** The key of a draft: the address of the place and the anchor inside it (a file and line, a thread, "summary"). */
export const draftKey = (place: string, anchor: string): string => `${place}|${anchor}`;

export const hasDraft = (key: string): boolean => drafts.has(key);

/** Forgets every draft (tests; and a reset of the app). */
export const clearDrafts = (): void => drafts.clear();

export interface DraftOptions {
  /** Close the composer (after a discard, or on Esc with nothing typed). */
  onClose: () => void;
  /** The composer is open. While it is, Esc reaches this hook before Back does. Default true. */
  open?: boolean;
}

export interface Draft {
  text: string;
  setText: (text: string) => void;
  /** There is typed text that closing would lose. */
  dirty: boolean;
  /** Esc was pressed on a composer with text: show the "Discard?" question (a `ConfirmDialog`) until `keep` or `discard`. */
  asking: boolean;
  /** What Esc does: close an empty composer, or start asking. Registered as the innermost Esc layer while open. */
  escape: () => void;
  /** Answer "keep writing": the question closes, the text stays. */
  keep: () => void;
  /** Answer "discard": drop the text and close the composer. */
  discard: () => void;
  /** The comment was sent (or deliberately emptied): forget the text without asking. */
  clear: () => void;
}

export function useDraft(key: string, { onClose, open = true }: DraftOptions): Draft {
  const [text, setTextState] = useState(() => drafts.get(key) ?? '');
  const [asking, setAsking] = useState(false);
  const latestKey = useRef(key);
  const close = useRef(onClose);
  close.current = onClose;

  // A different place or anchor has its own text; coming back to one gives its text back.
  useEffect(() => {
    if (latestKey.current === key) return;
    latestKey.current = key;
    setTextState(drafts.get(key) ?? '');
    setAsking(false);
  }, [key]);

  const dirty = text.trim() !== '';

  const setText = useCallback(
    (next: string) => {
      if (next.trim() === '') drafts.delete(key);
      else drafts.set(key, next);
      setTextState(next);
    },
    [key],
  );

  const escape = useCallback(() => {
    if (drafts.has(key)) setAsking(true);
    else close.current();
  }, [key]);

  const keep = useCallback(() => setAsking(false), []);

  const clear = useCallback(() => {
    drafts.delete(key);
    setTextState('');
    setAsking(false);
  }, [key]);

  const discard = useCallback(() => {
    clear();
    close.current();
  }, [clear]);

  useEscLayer(escape, open);

  return { text, setText, dirty, asking, escape, keep, discard, clear };
}

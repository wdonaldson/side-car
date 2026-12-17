import { useEffect, useRef } from 'react';

/**
 * What Esc closes first (FR-002): a menu, then a modal, then a composer, then Back. A menu and a modal close
 * themselves and mark the key handled; this registry is for the rungs the shell must know about: a composer (it asks
 * before discarding text) and a multi-selection (Esc never clears it without saying so).
 */
export interface EscLayer {
  /** Esc was pressed with this layer innermost. It closes itself, or asks first. */
  onEscape: () => void;
}

const layers: EscLayer[] = [];

/** Opens a layer; the innermost is the one opened last. The returned function closes it (twice is harmless). */
export function pushEscLayer(layer: EscLayer): () => void {
  layers.push(layer);
  return () => {
    const i = layers.lastIndexOf(layer);
    if (i >= 0) layers.splice(i, 1);
  };
}

export const topEscLayer = (): EscLayer | undefined => layers.at(-1);

let selection: { count: number; clear: () => void; warned: boolean } | null = null;

/** A screen says how many things are selected, and how to clear them. The returned function withdraws it. */
export function setEscSelection(count: number, clear: () => void): () => void {
  const mine = { count, clear, warned: false };
  selection = mine;
  return () => {
    if (selection === mine) selection = null;
  };
}

export const currentSelection = (): { count: number; warned: boolean } => ({ count: selection?.count ?? 0, warned: selection?.warned ?? false });

/** Esc was pressed once: the shell has said what Esc would do, and the next Esc does it. */
export function warnSelection(): void {
  if (selection !== null) selection.warned = true;
}

export function clearSelection(): void {
  selection?.clear();
}

/** While `active`, Esc reaches `onEscape` before anything outside the layer (a composer, a panel with unsaved text). */
export function useEscLayer(onEscape: () => void, active = true): void {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!active) return undefined;
    return pushEscLayer({ onEscape: () => latest.current() });
  }, [active]);
}

/** While mounted, tells the shell the selection size; a second Esc, after the shell has said so, clears it. */
export function useEscSelection(count: number, clear: () => void): void {
  const latest = useRef(clear);
  latest.current = clear;
  useEffect(() => {
    if (count < 2) return undefined;
    return setEscSelection(count, () => latest.current());
  }, [count]);
}

import type { Widths } from './split-math.js';

/** The part of `Storage` SplitView uses. */
export type WidthStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const key = (layoutId: string): string => `prdash.cols.${layoutId}`;
const isWidth = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** The widths the user has set for a layout (a side they never moved is absent), or null when none are usable. */
export function readWidths(store: WidthStore | null, layoutId: string): Partial<Widths> | null {
  if (store === null) return null;
  try {
    const raw = store.getItem(key(layoutId));
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return null;
    const { left, right } = v as Record<string, unknown>;
    if ((left !== undefined && !isWidth(left)) || (right !== undefined && !isWidth(right))) return null;
    const out: Partial<Widths> = {};
    if (left !== undefined) out.left = left as number;
    if (right !== undefined) out.right = right as number;
    return out.left === undefined && out.right === undefined ? null : out;
  } catch {
    return null;
  }
}

export function writeWidths(store: WidthStore | null, layoutId: string, widths: Partial<Widths>): void {
  try {
    const out: Partial<Widths> = {};
    if (widths.left !== undefined) out.left = Math.round(widths.left);
    if (widths.right !== undefined) out.right = Math.round(widths.right);
    store?.setItem(key(layoutId), JSON.stringify(out));
  } catch {
    // Storage may be full or blocked; the widths then last for this visit only.
  }
}

export function clearWidths(store: WidthStore | null, layoutId: string): void {
  try {
    store?.removeItem(key(layoutId));
  } catch {
    // Nothing to clear.
  }
}

/** The browser's localStorage when it is usable, else null. */
export function browserStore(): WidthStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

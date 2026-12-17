/** Pane-width arithmetic for SplitView: pure, so the clamp and key rules are unit-tested without a DOM. */

/**
 * The pixel limits. They mirror `--pane-*-min`, `--pane-step` and `--pane-step-large` in
 * theme/tokens.css; `tokens-sync.test.ts` fails if the two drift apart.
 */
export const LIMITS = { minLeft: 140, minMiddle: 360, minRight: 280, step: 16, stepLarge: 64 } as const;

export type Divider = 'left' | 'right';
export type Direction = 'ltr' | 'rtl';

export interface Widths {
  left: number;
  right: number;
}

/** Which side panes sit in the flow (an absent pane, or the right pane as a drawer, takes no width). */
export interface InFlow {
  left: boolean;
  right: boolean;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, hi));

/**
 * Fits the side-pane widths into a container. The middle pane keeps at least `minMiddle`. `moving` is the
 * divider being dragged: only its pane gives way. Without it (a window resize) the right pane shrinks first.
 */
export function clampWidths(total: number, widths: Widths, inFlow: InFlow, moving?: Divider, limits = LIMITS): Widths {
  const { minLeft, minMiddle, minRight } = limits;
  if (!inFlow.left && !inFlow.right) return { left: 0, right: 0 };
  if (inFlow.left && !inFlow.right) return { left: clamp(widths.left, minLeft, total - minMiddle), right: 0 };
  if (!inFlow.left) return { left: 0, right: clamp(widths.right, minRight, total - minMiddle) };
  if (moving === 'left') {
    const right = Math.max(widths.right, minRight);
    return { left: clamp(widths.left, minLeft, total - minMiddle - right), right };
  }
  if (moving === 'right') {
    const left = Math.max(widths.left, minLeft);
    return { left, right: clamp(widths.right, minRight, total - minMiddle - left) };
  }
  const left = Math.max(widths.left, minLeft);
  const right = clamp(widths.right, minRight, total - minMiddle - left);
  return { left: clamp(left, minLeft, total - minMiddle - right), right };
}

/**
 * How much a key press grows the pane a divider controls (negative shrinks it), or null for a key the
 * divider ignores. Arrow keys move the divider in the direction they point, so the sign depends on which
 * side the pane is on and on the page direction.
 */
export function keyGrowth(key: string, divider: Divider, dir: Direction, large: boolean): number | null {
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
  const step = large ? LIMITS.stepLarge : LIMITS.step;
  const towardEnd = (key === 'ArrowRight') === (dir === 'ltr');
  // Moving the divider toward the end edge grows a pane on the start side and shrinks one on the end side.
  return (divider === 'left') === towardEnd ? step : -step;
}

/** The width a pointer position gives the pane a divider controls. */
export function paneWidthFromPointer(
  divider: Divider,
  clientX: number,
  rect: { left: number; right: number },
  dir: Direction,
): number {
  const fromStart = dir === 'ltr' ? clientX - rect.left : rect.right - clientX;
  const fromEnd = dir === 'ltr' ? rect.right - clientX : clientX - rect.left;
  return divider === 'left' ? fromStart : fromEnd;
}

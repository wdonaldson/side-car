export type Placement = 'top' | 'bottom';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TooltipPlacementInput {
  trigger: Box;
  bubble: { width: number; height: number };
  viewport: { width: number; height: number };
  placement: Placement;
  /** Space between trigger and bubble. Mirrors `--tooltip-gap` (tokens-sync.test.ts). */
  gap: number;
  /** Space kept to the viewport edge. Mirrors `--tooltip-margin`. */
  margin: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, hi));

/**
 * Where a tooltip's bubble goes (position: fixed coordinates): centred on the trigger on the preferred side,
 * flipped when that side has no room, and kept inside the viewport so it never causes sideways scroll.
 */
export function tooltipPosition(input: TooltipPlacementInput): { left: number; top: number; placement: Placement } {
  const { trigger, bubble, viewport, gap, margin } = input;
  const above = trigger.top - gap - bubble.height;
  const below = trigger.top + trigger.height + gap;
  const fitsAbove = above >= margin;
  const fitsBelow = below + bubble.height <= viewport.height - margin;
  let placement = input.placement;
  if (placement === 'top' && !fitsAbove && fitsBelow) placement = 'bottom';
  else if (placement === 'bottom' && !fitsBelow && fitsAbove) placement = 'top';
  const wanted = placement === 'top' ? above : below;
  const top = clamp(wanted, margin, Math.max(margin, viewport.height - margin - bubble.height));
  const centred = trigger.left + trigger.width / 2 - bubble.width / 2;
  const left = clamp(centred, margin, Math.max(margin, viewport.width - margin - bubble.width));
  return { left, top, placement };
}

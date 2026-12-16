import { describe, expect, it } from 'vitest';
import { clampWidths, keyGrowth, LIMITS, paneWidthFromPointer } from './split-math.js';

const both = { left: true, right: true };

describe('clampWidths', () => {
  it('keeps widths that fit', () => {
    expect(clampWidths(1440, { left: 200, right: 400 }, both)).toEqual({ left: 200, right: 400 });
  });

  it('never lets the middle pane go below its minimum when the left divider moves', () => {
    const w = clampWidths(1000, { left: 900, right: 300 }, both, 'left');
    expect(w.left).toBe(1000 - LIMITS.minMiddle - 300);
    expect(1000 - w.left - w.right).toBeGreaterThanOrEqual(LIMITS.minMiddle);
  });

  it('never lets the middle pane go below its minimum when the right divider moves', () => {
    const w = clampWidths(1000, { left: 200, right: 900 }, both, 'right');
    expect(w).toEqual({ left: 200, right: 1000 - LIMITS.minMiddle - 200 });
  });

  it('keeps each side pane at or above its own minimum', () => {
    expect(clampWidths(1440, { left: 10, right: 10 }, both)).toEqual({ left: LIMITS.minLeft, right: LIMITS.minRight });
  });

  it('on a window resize, the right pane gives way before the left one', () => {
    const w = clampWidths(1000, { left: 300, right: 440 }, both);
    expect(w.left).toBe(300);
    expect(w.right).toBe(1000 - LIMITS.minMiddle - 300);
  });

  it('on a narrow window, both side panes shrink to their minimums before the middle pane does', () => {
    const w = clampWidths(800, { left: 300, right: 440 }, both);
    expect(800 - w.left - w.right).toBeGreaterThanOrEqual(LIMITS.minMiddle);
    expect(w.left).toBeGreaterThanOrEqual(LIMITS.minLeft);
    expect(w.right).toBeGreaterThanOrEqual(LIMITS.minRight);
  });

  it('handles two panes: only the left one in flow (the right is a drawer)', () => {
    expect(clampWidths(900, { left: 800, right: 400 }, { left: true, right: false })).toEqual({ left: 900 - LIMITS.minMiddle, right: 0 });
  });

  it('handles two panes: middle and right only', () => {
    expect(clampWidths(900, { left: 0, right: 800 }, { left: false, right: true })).toEqual({ left: 0, right: 900 - LIMITS.minMiddle });
  });

  it('a container smaller than the minimums gives the middle pane its minimum anyway', () => {
    const w = clampWidths(300, { left: 200, right: 0 }, { left: true, right: false });
    expect(w.left).toBe(LIMITS.minLeft);
  });
});

describe('keyGrowth', () => {
  it('ArrowRight grows the left pane and shrinks the right pane in a left-to-right page', () => {
    expect(keyGrowth('ArrowRight', 'left', 'ltr', false)).toBe(LIMITS.step);
    expect(keyGrowth('ArrowLeft', 'left', 'ltr', false)).toBe(-LIMITS.step);
    expect(keyGrowth('ArrowRight', 'right', 'ltr', false)).toBe(-LIMITS.step);
    expect(keyGrowth('ArrowLeft', 'right', 'ltr', false)).toBe(LIMITS.step);
  });

  it('flips in a right-to-left page', () => {
    expect(keyGrowth('ArrowLeft', 'left', 'rtl', false)).toBe(LIMITS.step);
    expect(keyGrowth('ArrowRight', 'right', 'rtl', false)).toBe(LIMITS.step);
  });

  it('Shift takes a large step', () => {
    expect(keyGrowth('ArrowRight', 'left', 'ltr', true)).toBe(LIMITS.stepLarge);
  });

  it('ignores other keys', () => {
    expect(keyGrowth('a', 'left', 'ltr', false)).toBeNull();
    expect(keyGrowth('ArrowUp', 'left', 'ltr', false)).toBeNull();
  });
});

describe('paneWidthFromPointer', () => {
  const rect = { left: 100, right: 1100 };
  it('measures from the container edge the pane sits on', () => {
    expect(paneWidthFromPointer('left', 400, rect, 'ltr')).toBe(300);
    expect(paneWidthFromPointer('right', 800, rect, 'ltr')).toBe(300);
    expect(paneWidthFromPointer('left', 800, rect, 'rtl')).toBe(300);
    expect(paneWidthFromPointer('right', 400, rect, 'rtl')).toBe(300);
  });
});

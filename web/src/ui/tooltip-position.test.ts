import { describe, expect, it } from 'vitest';
import { tooltipPosition } from './tooltip-position.js';

const viewport = { width: 390, height: 800 } as const; // eslint-disable-line prdash/no-literal-style -- geometry fixture, not CSS
const bubble = { width: 200, height: 40 } as const; // eslint-disable-line prdash/no-literal-style -- geometry fixture, not CSS
const wide = { width: 500, height: 40 } as const; // eslint-disable-line prdash/no-literal-style -- geometry fixture, not CSS
const short = { width: 390, height: 100 } as const; // eslint-disable-line prdash/no-literal-style -- geometry fixture, not CSS
const opts = { bubble, viewport, gap: 8, margin: 8 };
const trigger = (left: number, top: number, width = 80, height = 44) => ({ left, top, width, height });

describe('tooltipPosition', () => {
  it('centres the bubble above the trigger', () => {
    const p = tooltipPosition({ ...opts, trigger: trigger(150, 300), placement: 'top' });
    expect(p).toEqual({ left: 150 + 40 - 100, top: 300 - 8 - 40, placement: 'top' });
  });

  it('places it below when asked', () => {
    const p = tooltipPosition({ ...opts, trigger: trigger(150, 300), placement: 'bottom' });
    expect(p.top).toBe(300 + 44 + 8);
    expect(p.placement).toBe('bottom');
  });

  it('flips below when there is no room above', () => {
    const p = tooltipPosition({ ...opts, trigger: trigger(150, 20), placement: 'top' });
    expect(p.placement).toBe('bottom');
    expect(p.top).toBe(20 + 44 + 8);
  });

  it('flips above when there is no room below', () => {
    const p = tooltipPosition({ ...opts, trigger: trigger(150, 760), placement: 'bottom' });
    expect(p.placement).toBe('top');
  });

  it('keeps the bubble inside the viewport at the right and left edges', () => {
    const right = tooltipPosition({ ...opts, trigger: trigger(350, 300, 30), placement: 'top' });
    expect(right.left + bubble.width).toBeLessThanOrEqual(viewport.width - 8);
    expect(right.left).toBe(viewport.width - 8 - bubble.width);
    const left = tooltipPosition({ ...opts, trigger: trigger(0, 300, 30), placement: 'top' });
    expect(left.left).toBe(8);
  });

  it('starts at the margin when the bubble is wider than the viewport', () => {
    const p = tooltipPosition({ ...opts, bubble: wide, trigger: trigger(150, 300), placement: 'top' });
    expect(p.left).toBe(8);
  });

  it('clamps vertically when neither side has room', () => {
    const p = tooltipPosition({ ...opts, viewport: short, trigger: trigger(150, 20, 80, 60), placement: 'top' });
    expect(p.top).toBeGreaterThanOrEqual(8);
    expect(p.top + bubble.height).toBeLessThanOrEqual(100 - 8 + 0.001);
  });
});

/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BREAKPOINTS } from './layout-mode.js';
import { LIMITS } from './split-math.js';
import { TOOLTIP } from './Tooltip.js';

const px = (name: string): number => {
  const m = new RegExp(`--${name}:\\s*(\\d+)px;`).exec(css);
  if (m?.[1] === undefined) throw new Error(`token --${name} is not a plain px value`);
  return Number(m[1]);
};

const css = readFileSync(new URL('../theme/tokens.css', import.meta.url), 'utf8');

// The TypeScript layout code can't read CSS custom properties in jsdom or in a media query, so it keeps
// copies of a few sizes. This test fails when a copy and its token disagree.
describe('layout constants match the tokens', () => {
  it('pane limits', () => {
    expect(LIMITS.minLeft).toBe(px('pane-left-min'));
    expect(LIMITS.minMiddle).toBe(px('pane-middle-min'));
    expect(LIMITS.minRight).toBe(px('pane-right-min'));
    expect(LIMITS.step).toBe(px('pane-step'));
    expect(LIMITS.stepLarge).toBe(px('pane-step-large'));
  });

  it('breakpoints', () => {
    expect(BREAKPOINTS.medium).toBe(px('bp-medium'));
    expect(BREAKPOINTS.wide).toBe(px('bp-wide'));
  });

  it('tooltip spacing', () => {
    expect(TOOLTIP.gap).toBe(px('tooltip-gap'));
    expect(TOOLTIP.margin).toBe(px('tooltip-margin'));
  });

  it('the touch target is 44px', () => {
    expect(px('target')).toBe(44);
  });
});

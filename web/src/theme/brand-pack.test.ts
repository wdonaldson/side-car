/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The custom properties of the rule whose selector is exactly `selector`. */
function tokens(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if ((m[1] ?? '').trim() !== selector) continue;
    for (const d of (m[2] ?? '').matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[d[1] as string] = (d[2] as string).trim();
  }
  return out;
}

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string): number => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
/** WCAG contrast ratio of two #rrggbb colours. */
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe('sample brand pack (contoso)', () => {
  const base = { light: tokens(':root'), dark: tokens(":root[data-theme='dark']") };
  const brandLight = tokens(":root[data-brand='contoso']");
  const brandDark = tokens(":root[data-theme='dark'][data-brand='contoso']");
  const light = { ...base.light, ...brandLight };
  const dark = { ...base.dark, ...brandDark };

  it.each([
    ['light', light],
    ['dark', dark],
  ] as const)('keeps the accent readable as text and under a button label in the %s theme (WCAG AA, 4.5)', (_name, t) => {
    expect(ratio(t['--accent'] as string, t['--surface'] as string)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t['--accent'] as string, t['--bg'] as string)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t['--accent-ink'] as string, t['--accent'] as string)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t['--accent'] as string, t['--selection'] as string)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t['--bar-fg'] as string, t['--bar-bg'] as string)).toBeGreaterThanOrEqual(4.5);
  });

  it('does not restyle the status colours: their meaning is locked', () => {
    for (const k of [...Object.keys(brandLight), ...Object.keys(brandDark)]) {
      expect(k).not.toMatch(/^--(danger|warning|success|ai)/);
    }
  });

  it('changes the accent, so the pack is visible', () => {
    expect(light['--accent']).not.toBe(base.light['--accent']);
    expect(dark['--accent']).not.toBe(base.dark['--accent']);
  });

  it('applies the same dark values when the system theme is dark', () => {
    expect(tokens(":root[data-brand='contoso']:not([data-theme='light'])")).toEqual(brandDark);
  });
});

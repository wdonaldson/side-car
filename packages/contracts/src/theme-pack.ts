// Theme and brand pack: data, validated by JSON Schema. Section: theming. See ADR-0013, F16.

export const THEME_PACK_SCHEMA_VERSION = '1.0.0';

/** Semantic tokens only. Status tokens are locked: a pack may restyle them but not change their meaning. */
export interface ThemeTokens {
  color: Record<'bg' | 'surface' | 'text' | 'textMuted' | 'border' | 'accent' | 'focusRing', string>;
  status: Record<'critical' | 'warning' | 'ok' | 'info' | 'ai', string>;
  font: { body: string; mono: string; scale: readonly number[] };
  radius: Record<'sm' | 'md' | 'lg', string>;
}

export interface ThemePack {
  packSchemaVersion: string;
  id: string; name: string; version: string;
  base: 'light' | 'dark';
  tokens: Partial<ThemeTokens>;            // missing tokens fall back to the base theme
  brand?: { logo?: string /* embedded data URI */; productName?: string };
}

export interface PackValidation {
  ok: boolean;
  errors: readonly { path: string; message: string }[];          // schema errors: the pack is refused
  contrast: readonly { pair: string; ratio: number; min: number; passed: boolean }[]; // WCAG AA
}

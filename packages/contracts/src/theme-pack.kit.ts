// Contract test kit for the theme and brand pack, a data extension point (ADR-0013, F16): a pack is JSON, validated by a schema.
// Run it against the validator with packs it must accept and packs it must refuse. It imports vitest, so only test files import it:
// reachable as `@prdash/contracts/kits/theme-pack`, never from the barrel.

import { describe, expect, it } from 'vitest';
import { expectNoProblems } from './kit-support.js';
import { THEME_PACK_SCHEMA_VERSION, type PackValidation, type ThemePack } from './theme-pack.js';

export interface ThemePackValidatorUnderTest {
  validate(pack: unknown): PackValidation;
  /** Packs that must validate: a built-in and a sample client pack. */
  valid: readonly ThemePack[];
  /** Packs that must be refused, with the path the error must name. */
  invalid: readonly { name: string; pack: unknown; path: string }[];
}

const validationProblems = (v: PackValidation): string[] => {
  const out: string[] = [];
  if (typeof v.ok !== 'boolean') out.push('ok must be a boolean');
  if (!Array.isArray(v.errors)) out.push('errors must be an array');
  else v.errors.forEach((e, i) => { if (typeof e.path !== 'string' || typeof e.message !== 'string' || e.message === '') out.push(`errors[${i}] needs a path and a message`); });
  if (!Array.isArray(v.contrast)) out.push('contrast must be an array');
  else v.contrast.forEach((c, i) => {
    if (typeof c.pair !== 'string' || !Number.isFinite(c.ratio) || !Number.isFinite(c.min)) out.push(`contrast[${i}] needs a pair, a ratio and a minimum`);
    else if (c.passed !== c.ratio >= c.min) out.push(`contrast[${i}] (${c.pair}): passed must equal ratio >= min`);
  });
  return out;
};

export function themePackContract(name: string, factory: () => ThemePackValidatorUnderTest | Promise<ThemePackValidatorUnderTest>): void {
  describe(`Theme pack contract: ${name}`, () => {
    it('names the schema version packs are written against', () => {
      expect(THEME_PACK_SCHEMA_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    });

    it('accepts every valid pack, with no errors and a contrast row that passes', async () => {
      const { validate, valid } = await factory();
      expect(valid.length).toBeGreaterThan(0);
      for (const pack of valid) {
        const v = validate(pack);
        expectNoProblems(validationProblems(v));
        expect(v.ok, `${pack.id}: ${v.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`).toBe(true);
        expect(v.errors).toEqual([]);
        expect(v.contrast.every((c) => c.passed), `${pack.id}: a contrast pair fails WCAG AA`).toBe(true);
      }
    });

    it('refuses every invalid pack and names the path of the error', async () => {
      const { validate, invalid } = await factory();
      expect(invalid.length).toBeGreaterThan(0);
      for (const { name: what, pack, path } of invalid) {
        const v = validate(pack);
        expectNoProblems(validationProblems(v));
        expect(v.ok, what).toBe(false);
        expect(v.errors.map((e) => e.path), what).toContain(path);
      }
    });
  });
}

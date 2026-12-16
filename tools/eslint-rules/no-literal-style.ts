/**
 * prdash/no-literal-style (AC-F00-5.3, constitution XII, F16). Literal colours, fonts, radii and fixed pixel widths live
 * only in web/src/theme/tokens; everywhere else in the web, a style says which token it wants. The stylelint config
 * (.stylelintrc.json) does the same for CSS files. Each message names what to use instead.
 * Erasable TypeScript only: ESLint loads this file through Node's type stripping.
 */
import type { Rule } from 'eslint';

const KEYWORDS = /^(inherit|initial|unset|revert|none|transparent|currentcolor|auto|normal)$/i;
const isToken = (v: string): boolean => /^var\(--[\w-]+\)$/.test(v.trim());
const COLOR_WORDS = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(/i;
const NAMED = /^(red|green|blue|black|white|gr[ae]y|silver|orange|yellow|purple|pink|brown|cyan|magenta|navy|teal|lime|maroon|olive|aqua|fuchsia|gold|indigo|violet|crimson|coral|salmon|tan|ivory|beige)$/i;

const COLOR_KEYS = /^(color|background|backgroundColor|borderColor|border(Top|Right|Bottom|Left)Color|outlineColor|caretColor|fill|stroke|textDecorationColor|accentColor|boxShadow|textShadow|border|border(Top|Right|Bottom|Left)|outline)$/;
const FONT_KEYS = /^(fontFamily|font)$/;
const RADIUS_KEYS = /^border((Top|Bottom)(Left|Right)|(Start|End)(Start|End))?Radius$/;
const WIDTH_KEYS = /^(width|minWidth|maxWidth|flexBasis|inlineSize|minInlineSize|maxInlineSize)$/;

const COLOR_MSG = 'Use a colour token: var(--fg), var(--bg), var(--muted) or var(--line), or add one to web/src/theme/tokens.css.';

const inTokens = (file: string): boolean => /(^|\/)web\/src\/theme\/tokens[^/]*$/.test(file.split('\\').join('/'));

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      colour: `Literal colour "{{value}}". ${COLOR_MSG}`,
      font: 'Literal font "{{value}}". Use var(--font) (or add a font token to web/src/theme/tokens.css).',
      radius: 'Literal radius "{{value}}". Use a radius token, var(--radius-1) and the like; add it to web/src/theme/tokens.css if it is missing.',
      width: 'Fixed width "{{value}}". Use a fluid width: %, fr, ch, rem, min(), clamp() or a size token, not px (constitution XII).',
    },
  },
  create(context) {
    if (inTokens(context.filename)) return {};
    const text = (n: Rule.Node | null | undefined): string | undefined => {
      if (n === null || n === undefined) return undefined;
      const node = n as unknown as { type: string; value?: unknown; quasis?: { value: { cooked?: string | null } }[]; expressions?: unknown[] };
      if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
      if (node.type === 'Literal' && typeof node.value === 'number') return String(node.value);
      if (node.type === 'TemplateLiteral' && node.expressions?.length === 0) return node.quasis?.[0]?.value.cooked ?? undefined;
      return undefined;
    };
    const keyName = (p: { key: { type: string; name?: string; value?: unknown }; computed: boolean }): string | undefined =>
      p.key.type === 'Identifier' && !p.computed ? p.key.name : typeof p.key.value === 'string' ? p.key.value : undefined;

    return {
      Property(node) {
        const name = keyName(node as never);
        const value = text(node.value as Rule.Node);
        if (name === undefined || value === undefined || value === '') return;
        const isNumber = (node.value as { value?: unknown }).value !== undefined && typeof (node.value as { value?: unknown }).value === 'number';
        if (COLOR_KEYS.test(name) && !isNumber) {
          const bad = COLOR_WORDS.test(value) || (!isToken(value) && !KEYWORDS.test(value) && value.split(/\s+/).some((w) => NAMED.test(w)));
          if (bad) context.report({ node: node.value, messageId: 'colour', data: { value } });
        } else if (FONT_KEYS.test(name)) {
          if (!isToken(value) && !KEYWORDS.test(value)) context.report({ node: node.value, messageId: 'font', data: { value } });
        } else if (RADIUS_KEYS.test(name)) {
          if (!isToken(value) && !KEYWORDS.test(value) && value !== '0') context.report({ node: node.value, messageId: 'radius', data: { value } });
        } else if (WIDTH_KEYS.test(name)) {
          const fixed = isNumber ? value !== '0' : /(^|[\s(,])\d+(\.\d+)?px\b/.test(value);
          if (fixed) context.report({ node: node.value, messageId: 'width', data: { value: isNumber ? `${value}px` : value } });
        }
      },
      Literal(node) {
        // A colour literal anywhere that a Property check did not already cover (a variable, an argument, JSX text).
        if (typeof node.value !== 'string' || node.parent.type === 'Property') return;
        if (COLOR_WORDS.test(node.value) && /^\s*(#[0-9a-f]{3,8}|(rgb|hsl|hwb|lab|lch|oklab|oklch)a?\([^)]*\))\s*$/i.test(node.value)) {
          context.report({ node, messageId: 'colour', data: { value: node.value } });
        }
      },
    };
  },
};

export default rule;

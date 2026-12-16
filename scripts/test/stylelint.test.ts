import { fileURLToPath } from 'node:url';
import stylelint from 'stylelint';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** Lints `css` as if it were `path` in the repository, with the repository's stylelint config. */
async function lint(path: string, css: string): Promise<string[]> {
  const res = await stylelint.lint({ code: css, codeFilename: `${root}${path}`, configFile: `${root}.stylelintrc.json` });
  return res.results.flatMap((r) => r.warnings.map((w) => `${w.rule}: ${w.text}`));
}

const FILE = 'web/src/shell/shell.css';

describe('stylelint: tokens only @AC-F00-5.3', () => {
  it('fails a hex colour and names the tokens @TM-STYLE-LITERAL', async () => {
    const found = await lint(FILE, '.a { color: #ff0000; }');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^color-no-hex: .*var\(--fg\).*var\(--bg\).*var\(--muted\).*var\(--line\).*web\/src\/theme\/tokens\.css/);
  });

  it('fails colour functions and named colours', async () => {
    expect((await lint(FILE, '.a { background: rgb(0 0 0); }'))[0]).toMatch(/^function-disallowed-list: .*colour token/);
    expect((await lint(FILE, '.a { border: 1px solid hsl(10 20% 30%); }'))[0]).toMatch(/colour token/);
    expect((await lint(FILE, '.a { color: red; }'))[0]).toMatch(/^color-named: .*colour token/);
  });

  it('fails a literal font family and the font shorthand', async () => {
    expect((await lint(FILE, ".a { font-family: 'Arial', sans-serif; }"))[0]).toMatch(/var\(--font\)/);
    expect((await lint(FILE, '.a { font: 14px/1.4 var(--font); }'))[0]).toMatch(/^property-disallowed-list: Literal font.*font shorthand/);
  });

  it('fails a literal radius', async () => {
    const found = await lint(FILE, '.a { border-radius: 8px; } .b { border-top-left-radius: 0.5rem; } .c { border-radius: 50%; }');
    expect(found).toHaveLength(3);
    expect(found[0]).toMatch(/^declaration-property-value-disallowed-list: Literal radius.*--radius-1/);
  });

  it('fails a fixed pixel width, and allows fluid ones', async () => {
    const found = await lint(FILE, '.a { width: 320px; } .b { max-width: min(100%, 640px); } .c { grid-template-columns: 200px 1fr; } .d { min-width: calc(100% - 16px); }');
    expect(found).toHaveLength(4);
    expect(found[0]).toMatch(/^declaration-property-unit-disallowed-list: Fixed width.*%, fr, ch, rem, min\(\), clamp\(\) or a size token/);
    expect(await lint(FILE, '.a { width: 100%; max-width: 40rem; min-width: 0; flex-basis: 20ch; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); width: clamp(10rem, 50%, 40rem); }')).toEqual([]);
  });

  it('allows tokens, keywords and the shell as it is today', async () => {
    expect(
      await lint(
        FILE,
        '.shell { display: flex; gap: var(--space-2); padding: var(--space-2) var(--space-3); color: var(--fg); background: var(--bg); border-bottom: 1px solid var(--line); font-family: var(--font); border-radius: var(--radius-1); border: none; color: currentColor; background: transparent; }',
      ),
    ).toEqual([]);
  });

  it('leaves the token files alone, where the literals live', async () => {
    expect(await lint('web/src/theme/tokens.css', ':root { --bg: #ffffff; --font: system-ui; --radius-1: 4px; --w: 320px; }')).toEqual([]);
    expect(await lint('web/src/theme/tokens.dark.css', ':root { --bg: #000; }')).toEqual([]);
  });
});

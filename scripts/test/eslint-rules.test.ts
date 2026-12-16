import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
let eslint: ESLint;
beforeAll(() => {
  eslint = new ESLint({ cwd: root });
});

/** Lints `code` as if it lived at `path` in the repository, with the repository's own config. */
async function lint(path: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${root}${path}` });
  return (result?.messages ?? []).map((m) => `${m.ruleId ?? 'parse'}: ${m.message}`);
}
const rules = async (path: string, code: string): Promise<string[]> => (await lint(path, code)).map((m) => m.split(':')[0] ?? '');

describe('prdash/no-raw-setting @AC-F00-5.2', () => {
  const read = "export const level = process.env['PRDASH_LOG'];\n";

  it('fails a process.env read in a section, naming the resolver to use @TM-SETTING-RAW', async () => {
    const found = await lint('server/src/sections/ranking/index.ts', read);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^prdash\/no-raw-setting: .*process\.env.*settings\.resolver\.get\(key, scope, who\).*server\/src\/config\.ts/);
  });

  it('fails destructuring and passing the whole environment', async () => {
    expect(await rules('server/src/sections/focus/a.ts', "const { HOME } = process.env;\nexport const h = HOME;\n")).toEqual(['prdash/no-raw-setting']);
    expect(await rules('server/src/sections/focus/b.ts', "export const e = { ...process.env };\n")).toEqual(['prdash/no-raw-setting']);
    expect(await rules('web/src/shell/c.ts', "export const e = process.env;\n")).toEqual(['prdash/no-raw-setting']);
  });

  it('allows composition roots, config, tests, tools and mocks', async () => {
    for (const path of ['server/src/bin/dev.ts', 'server/src/registrations.ts', 'server/src/config.ts', 'server/test/x.test.ts', 'server/src/sections/ranking/test/x.test.ts', 'scripts/x.ts', 'tools/x.ts', 'mocks/engine/src/engine.ts', 'e2e/shell/x.spec.ts', 'playwright.config.ts']) {
      expect(await rules(path, read), path).toEqual([]);
    }
  });

  it('fails naming the override table outside settings and storage @TM-SETTING-RAW', async () => {
    const sql = "export const q = 'SELECT value FROM setting_override WHERE key = ?';\n";
    const found = await lint('server/src/sections/sync/adapters/repo.ts', sql);
    expect(found[0]).toMatch(/^prdash\/no-raw-setting: .*setting_override.*settings\.resolver\.get/);
    expect(await rules('server/src/sections/settings/adapters/repo.ts', sql)).toEqual([]);
    expect(await rules('server/src/sections/storage/migrations.ts', sql)).toEqual([]);
    expect(await rules('server/src/sections/sync/adapters/t.ts', 'export const q = `SELECT * FROM setting_override`;\n')).toEqual(['prdash/no-raw-setting']);
  });
});

describe('prdash/no-console @AC-F00-8.4', () => {
  const log = "export const run = () => { console.log('hello'); };\n";

  it('fails console.* in a section, naming the logger to use', async () => {
    const found = await lint('server/src/sections/sync/poll.ts', log);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^prdash\/no-console: Do not use console\.log\. Log through the section logger .*LoggerFactory.*prdash:<section>:<component>/);
  });

  it('fails every console method, in server, web and packages', async () => {
    for (const method of ['error', 'warn', 'info', 'debug', 'trace']) {
      const code = `export const run = () => { console.${method}('x'); };\n`;
      for (const path of ['server/src/sections/focus/a.ts', 'web/src/shell/a.tsx', 'packages/core/src/a.ts', 'server/src/server.ts']) {
        expect(await rules(path, code), `${method} in ${path}`).toEqual(['prdash/no-console']);
      }
    }
    expect(await rules('server/src/sections/focus/b.ts', "export const run = () => { console['log']('x'); };\n")).toEqual(['prdash/no-console']);
  });

  it('allows launchers, tests, stories, tools, scripts, mocks, e2e and config files', async () => {
    for (const path of ['server/src/bin/dev.ts', 'server/test/x.test.ts', 'server/src/sections/focus/test/x.test.ts', 'web/src/shell/A.stories.tsx', 'scripts/x.ts', 'tools/x.ts', 'mocks/engine/src/engine.ts', 'e2e/perf/x.perf.ts', 'playwright.config.ts']) {
      expect(await rules(path, log), path).toEqual([]);
    }
  });

  it('does not mind a variable or property that is merely named console', async () => {
    expect(await rules('server/src/sections/focus/c.ts', 'export const a = { console: 1 };\nexport const b = a.console;\n')).toEqual([]);
  });
});

describe('connector write port, symbol level @AC-F00-4.2', () => {
  it('fails .writes and { writes } outside actions @TM-WRITE-IMPORT', async () => {
    const use = 'export const send = (c: { create(): { writes: unknown } }) => c.create().writes;\n';
    expect(await rules('server/src/sections/focus/x.ts', use)).toEqual(['no-restricted-syntax']);
    const destructure = 'export const f = (c: { create(): { reads: unknown; writes: unknown } }) => { const { writes } = c.create(); return writes; };\n';
    expect(await rules('server/src/sections/sync/x.ts', destructure)).toEqual(['no-restricted-syntax']);
    expect((await lint('web/src/shell/x.ts', use))[0]).toMatch(/Only the actions section/);
  });

  it('allows actions, contracts, mocks and tests to touch the write port', async () => {
    const use = 'export const send = (c: { create(): { writes: unknown } }) => c.create().writes;\n';
    for (const path of ['server/src/sections/actions/x.ts', 'packages/contracts/src/x.ts', 'mocks/github/src/x.ts', 'server/src/sections/focus/test/x.test.ts']) {
      expect(await rules(path, use), path).toEqual([]);
    }
  });
});

describe('prdash/no-literal-style @AC-F00-5.3', () => {
  const style = (body: string): string => `export const s = ${body};\n`;

  it('fails a literal colour and names the tokens @TM-STYLE-LITERAL', async () => {
    const found = await lint('web/src/shell/Shell.tsx', style("{ color: '#ff0000', background: 'rgb(0, 0, 0)' }"));
    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(/^prdash\/no-literal-style: Literal colour "#ff0000".*var\(--fg\).*var\(--bg\).*web\/src\/theme\/tokens\.css/);
  });

  it('fails a hex colour anywhere in a string, and a named colour in a colour property', async () => {
    expect(await rules('web/src/shell/a.ts', "export const c = '#1d2330';\n")).toEqual(['prdash/no-literal-style']);
    expect(await rules('web/src/shell/b.ts', style("{ color: 'red' }"))).toEqual(['prdash/no-literal-style']);
    expect(await rules('web/src/shell/c.ts', style("{ border: '1px solid #ccc' }"))).toEqual(['prdash/no-literal-style']);
  });

  it('fails a literal font family and radius, and a fixed px width @TM-STYLE-LITERAL', async () => {
    const font = await lint('web/src/shell/a.ts', style("{ fontFamily: 'Arial, sans-serif' }"));
    expect(font[0]).toMatch(/Literal font.*var\(--font\)/);
    const radius = await lint('web/src/shell/b.ts', style('{ borderRadius: 4 }'));
    expect(radius[0]).toMatch(/Literal radius.*--radius/);
    expect((await lint('web/src/shell/c.ts', style("{ borderRadius: '8px' }")))[0]).toMatch(/Literal radius/);
    const width = await lint('web/src/shell/d.ts', style('{ width: 320, maxWidth: "640px" }'));
    expect(width).toHaveLength(2);
    expect(width[0]).toMatch(/Fixed width.*%, fr, ch, rem, min\(\), clamp\(\) or a size token/);
  });

  it('allows tokens, fluid widths and keywords', async () => {
    const ok = style("{ color: 'var(--fg)', background: 'var(--bg)', border: '1px solid var(--line)', fontFamily: 'var(--font)', borderRadius: 'var(--radius-1)', width: '100%', maxWidth: 'min(100%, 40rem)', minWidth: 0, color2: 'inherit', borderRadius2: 0 }");
    expect(await rules('web/src/shell/ok.ts', ok)).toEqual([]);
    expect(await rules('web/src/shell/ok2.ts', style("{ color: 'currentColor', background: 'transparent', width: 'calc(100% - var(--space-3))' }"))).toEqual([]);
  });

  it('leaves the token files, and everything outside web, alone', async () => {
    const literal = style("{ color: '#ff0000', borderRadius: 4, width: 320 }");
    expect(await rules('web/src/theme/tokens.ts', literal)).toEqual([]);
    expect(await rules('server/src/sections/focus/x.ts', literal)).toEqual([]);
    expect(await rules('scripts/x.ts', literal)).toEqual([]);
  });
});

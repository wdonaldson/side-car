import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// F18 T038 (AC-F18-8.7): only `NoData` says why a screen is empty. A screen cannot know whether a source is connected (#677 is what that
// looked like), so a "no source" sentence anywhere else is a bug. The two places that list sources they read themselves are the
// exceptions: the Sources panel (it reads the sources) and About (it lists the registered connectors).

const SRC = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED = new Set(['ui/no-data.ts', 'sections/sync/SourcesPanel.tsx', 'sections/sync/sources-fixtures.ts', 'shell/app/AboutScreen.tsx']);
const SENTENCES = [/no source is connected/i, /nothing is connected/i, /no sources? (is|are) connected/i, /No source yet/];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : files(path);
    return /\.tsx?$/.test(name) && !/\.(test|stories)\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('the sentences about no source', () => {
  it('are written in NoData and nowhere else @AC-F18-8.7', () => {
    const offenders = files(SRC)
      .map((f) => relative(SRC, f))
      .filter((f) => !ALLOWED.has(f))
      .flatMap((f) => SENTENCES.filter((re) => re.test(readFileSync(join(SRC, f), 'utf8'))).map((re) => `${f}: ${String(re)}`));
    expect(offenders).toEqual([]);
  });
});

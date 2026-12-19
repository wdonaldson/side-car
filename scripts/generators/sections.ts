/**
 * gen:sections and check:sections-file (F00 T102, ADR-0025). `sections.json` is assembled from `sections/<id>.json`, one file per section, so a
 * change that adds or edits a section edits only its file instead of the one manifest every section change edits. Sections are listed by tier
 * (web sections last), then by id. Run `npm run gen -- sections` after changing a file; `npm run checks` fails when `sections.json` is not what
 * the files say. `check:sections` still validates the assembled manifest (schema, graph, the table in docs/architecture.md).
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface SectionFile {
  id: string;
  tier: number | 'web';
  [key: string]: unknown;
}

const rank = (tier: number | 'web'): number => (tier === 'web' ? Number.MAX_SAFE_INTEGER : tier);

export function renderManifest(sections: readonly SectionFile[]): string {
  const sorted = [...sections].sort((a, b) => rank(a.tier) - rank(b.tier) || a.id.localeCompare(b.id));
  return `${JSON.stringify({ $schema: './scripts/schema/sections.schema.json', version: 1, sections: sorted }, null, 2)}\n`;
}

export function readSections(dir: string): SectionFile[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((file) => {
      const section = JSON.parse(readFileSync(`${dir}${file}`, 'utf8')) as SectionFile;
      if (`${section.id}.json` !== file) throw new Error(`sections/${file} has id "${section.id}". Fix: name the file <id>.json.`);
      return section;
    });
}

function main(): void {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const want = renderManifest(readSections(`${root}sections/`));
  const file = `${root}sections.json`;
  if (process.argv.includes('--check')) {
    let have = '';
    try {
      have = readFileSync(file, 'utf8');
    } catch {
      // No manifest yet: stale.
    }
    if (have !== want) {
      process.stderr.write('check:sections-file failed: sections.json is not what sections/*.json say. Fix: run "npm run gen -- sections".\n');
      process.exit(1);
    }
    process.stdout.write('check:sections-file: sections.json is assembled from sections/*.json.\n');
    return;
  }
  writeFileSync(file, want);
  process.stdout.write('gen:sections: wrote sections.json\n');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();

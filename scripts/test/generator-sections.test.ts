import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readSections, renderManifest } from '../generators/sections.js';

// F00 T102 (ADR-0025): sections.json is assembled from one file per section in sections/.

const section = (id: string, tier: number | 'web') => ({ id, tier, paths: [`server/src/sections/${id}`], dependsOn: [] });

describe('the sections manifest', () => {
  it('lists sections by tier with web last, then by id, whatever order the files were found in', () => {
    const files = [section('ui', 'web'), section('sync', 3), section('storage', 1), section('actions', 3)];
    const sections = (JSON.parse(renderManifest(files)) as { sections: { id: string }[] }).sections.map((s) => s.id);
    expect(sections).toEqual(['storage', 'actions', 'sync', 'ui']);
    expect(renderManifest(files)).toBe(renderManifest([...files].reverse()));
  });

  it('keeps the schema pointer and version, and ends with a newline', () => {
    const text = renderManifest([section('storage', 1)]);
    expect(JSON.parse(text)).toMatchObject({ $schema: './scripts/schema/sections.schema.json', version: 1 });
    expect(text.endsWith('}\n')).toBe(true);
  });

  it('is what the files say now, and each file is named for its id', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const files = readSections(`${root}sections/`);
    expect(files.length).toBe(23);
    expect(readFileSync(`${root}sections.json`, 'utf8')).toBe(renderManifest(files));
  });
});

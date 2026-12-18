import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  combineSectionFiles,
  checkAgainstArchitecture,
  checkGraph,
  checkSchema,
  checkSections,
  parseArchitectureTable,
  type Manifest,
  type Section,
} from '../check-sections.js';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const section = (id: string, over: Partial<Section> = {}): Section => ({
  id,
  tier: 1,
  paths: [`server/src/sections/${id}`],
  dependsOn: [],
  epics: ['F13'],
  namespace: `prdash:${id}`,
  suites: { unit: id, proof: { kind: 'e2e', path: `e2e/${id}` } },
  ...over,
});

const manifest = (...sections: Section[]): Manifest => ({ version: 1, sections });

const TABLE = `
| Tier | Section | Responsibility | Owns (data) | Epics | May depend on | Test-first scope | Proof suite | Log namespace |
|---|---|---|---|---|---|---|---|---|
| 1 | \`storage\` | SQLite | schema | F13, F00 | core | migration runner | \`e2e/storage\` | \`prdash:storage\` |
| 1 | \`credentials\` | Refs | \`credential_ref\` | F12 | storage | expiry | \`e2e/credentials\` | \`prdash:credentials\` |
| 2 | \`connectors\` | Platforms | none | F01 | credentials | mapping | integration (contract suite) | \`prdash:connectors\` |
| 3 | \`sync\` | Polling | cache | F01 | connectors (read), credentials, storage | dedupe | \`e2e/sync\` | \`prdash:sync\` |
| 7 | \`service\` | Server | token | F13, F00 | every section (composition) | token | \`e2e/service\` | \`prdash:service\` |
| web | \`theming\` | Tokens | pack | F16 | shared | contrast | \`e2e/theming\` (pixel diffs) | \`prdash:theming\` |
`;

const withWebDependingOn = (dep: string) => section('ranking', { dependsOn: [dep], paths: ['server/src/sections/ranking', 'web/src/sections/ranking'] });

describe('parseArchitectureTable', () => {
  const rows = parseArchitectureTable(`# Architecture\n\n## Sections\n\nIntro.\n\n${TABLE}\n## Next\n\n| Tier | Section |\n|---|---|\n| 9 | \`other\` |\n`);

  it('reads one row per section, in order', () => {
    expect(rows.map((r) => r.id)).toEqual(['storage', 'credentials', 'connectors', 'sync', 'service', 'theming']);
  });

  it('reads tiers as numbers, or "web"', () => {
    expect(rows.map((r) => r.tier)).toEqual([1, 1, 2, 3, 7, 'web']);
  });

  it('reads may-depend-on, dropping notes in parentheses', () => {
    expect(rows[3]?.dependsOn).toEqual(['connectors', 'credentials', 'storage']);
    expect(rows[0]?.dependsOn).toEqual(['core']);
  });

  it('marks "every section" as the composition wildcard', () => {
    expect(rows[4]?.dependsOn).toEqual(['*']);
  });

  it('reads the epic ids, once each', () => {
    expect(rows[0]?.epics).toEqual(['F00', 'F13']);
  });

  it('reads the proof suite as an e2e path or an integration suite', () => {
    expect(rows.map((r) => r.proof)).toEqual([
      { kind: 'e2e', path: 'e2e/storage' },
      { kind: 'e2e', path: 'e2e/credentials' },
      { kind: 'integration' },
      { kind: 'e2e', path: 'e2e/sync' },
      { kind: 'e2e', path: 'e2e/service' },
      { kind: 'e2e', path: 'e2e/theming' },
    ]);
  });

  it('reads the log namespace', () => {
    expect(rows.map((r) => r.namespace)).toEqual(['prdash:storage', 'prdash:credentials', 'prdash:connectors', 'prdash:sync', 'prdash:service', 'prdash:theming']);
  });

  it('lists the required columns that have an empty cell', () => {
    const gap = parseArchitectureTable(
      `## Sections\n\n${TABLE.replace('| schema | F13, F00 |', '|  | F13, F00 |')}`,
    );
    expect(gap[0]?.empty).toEqual(['Owns (data)']);
    expect(rows[0]?.empty).toEqual([]);
  });

  it('names a required column that the table lacks', () => {
    const noNamespace = TABLE.replace(' | Log namespace |', ' |');
    expect(() => parseArchitectureTable(`## Sections\n\n${noNamespace}`)).toThrow(/no "Log namespace" column/);
  });

  it('throws when the Sections table is missing', () => {
    expect(() => parseArchitectureTable('# nothing here')).toThrow(/Sections table/);
  });
});

describe('checkSchema', () => {
  const schema = JSON.parse(read('scripts/schema/sections.schema.json')) as Parameters<typeof checkSchema>[1];

  it('accepts a well-formed manifest', () => {
    expect(checkSchema(manifest(section('storage')), schema)).toEqual([]);
  });

  it('names the section and the field of a malformed entry', () => {
    const bad = manifest(section('storage', { namespace: 'storage' }));
    const problems = checkSchema(bad, schema);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/sections\[0\] \("storage"\).*namespace/);
    expect(problems[0]).toMatch(/Fix:/);
  });

  it('rejects a missing field', () => {
    const incomplete: Partial<Section> = section('storage');
    delete incomplete.epics;
    const problems = checkSchema({ version: 1, sections: [incomplete as Section] }, schema);
    expect(problems.join('\n')).toMatch(/missing required property "epics"/);
  });
});

describe('checkGraph', () => {
  it('passes a downward graph with a listed same-tier edge', () => {
    const m = manifest(
      section('storage'),
      section('credentials', { dependsOn: ['storage', 'core'] }),
      section('connectors', { tier: 2, dependsOn: ['credentials'] }),
    );
    expect(checkGraph(m)).toEqual([]);
  });

  it('names a dependsOn entry that is not a section', () => {
    const problems = checkGraph(manifest(section('storage', { dependsOn: ['nope'] })));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/section "storage".*"nope"/);
    expect(problems[0]).toMatch(/Fix:/);
  });

  it('rejects a dependency on a higher tier and names both tiers', () => {
    const m = manifest(section('storage', { dependsOn: ['connectors'] }), section('connectors', { tier: 2 }));
    const problems = checkGraph(m);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/section "storage" \(tier 1\).*"connectors" \(tier 2\)/);
    expect(problems[0]).toMatch(/Fix:/);
  });

  it('rejects a cycle between same-tier sections and prints it', () => {
    const m = manifest(section('a', { dependsOn: ['b'] }), section('b', { dependsOn: ['a'] }));
    const problems = checkGraph(m);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/cycle: a -> b -> a/);
  });

  it('rejects a self dependency', () => {
    expect(checkGraph(manifest(section('a', { dependsOn: ['a'] })))[0]).toMatch(/section "a" depends on itself/);
  });

  it('lets web sections depend on web sections and shared, but not on server sections', () => {
    const ok = manifest(
      section('theming', { tier: 'web', dependsOn: ['shared'] }),
      section('shell', { tier: 'web', dependsOn: ['theming', 'shared'] }),
    );
    expect(checkGraph(ok)).toEqual([]);
    const bad = manifest(section('storage'), section('shell', { tier: 'web', dependsOn: ['storage'] }));
    expect(checkGraph(bad)[0]).toMatch(/web section "shell".*"storage".*only shared/);
  });

  it('lets a section with a web folder depend on the web ui section, and no other web section (ADR-0023)', () => {
    const ui = section('ui', { tier: 'web', dependsOn: [] });
    const withWeb = section('ranking', { dependsOn: ['ui'], paths: ['server/src/sections/ranking', 'web/src/sections/ranking'] });
    expect(checkGraph(manifest(ui, withWeb))).toEqual([]);
    const serverOnly = section('storage', { dependsOn: ['ui'], paths: ['server/src/sections/storage'] });
    expect(checkGraph(manifest(ui, serverOnly))[0]).toMatch(/section "storage".*web section "ui"/);
    const other = section('theming', { tier: 'web', dependsOn: ['shared'] });
    expect(checkGraph(manifest(other, withWebDependingOn('theming')))[0]).toMatch(/section "ranking".*web section "theming"/);
  });

  it('rejects a server section that depends on a web section', () => {
    const bad = manifest(section('theming', { tier: 'web' }), section('storage', { dependsOn: ['theming'] }));
    expect(checkGraph(bad)[0]).toMatch(/section "storage".*web section "theming"/);
  });

  it('rejects anything that depends on service', () => {
    const bad = manifest(section('service', { tier: 7 }), section('notifications', { tier: 7, dependsOn: ['service'] }));
    expect(checkGraph(bad)[0]).toMatch(/nothing may depend on "service"/);
  });

  it('rejects duplicate ids, paths, namespaces and unit project names', () => {
    const a = section('a');
    const b = section('b', { paths: a.paths, namespace: a.namespace, suites: { unit: 'a', proof: { kind: 'e2e', path: 'e2e/b' } } });
    const text = checkGraph(manifest(a, b, section('a'))).join('\n');
    expect(text).toMatch(/duplicate section id "a"/);
    expect(text).toMatch(/path "server\/src\/sections\/a" is owned by both/);
    expect(text).toMatch(/namespace "prdash:a" is used by both/);
    expect(text).toMatch(/unit project "a" is used by both/);
  });
});

describe('checkAgainstArchitecture', () => {
  const rows = parseArchitectureTable(`## Sections\n\n${TABLE}`);
  const matching = manifest(
    section('storage', { dependsOn: ['core'], epics: ['F00', 'F13'] }),
    section('credentials', { dependsOn: ['storage'], epics: ['F12'] }),
    section('connectors', {
      tier: 2,
      dependsOn: ['credentials'],
      epics: ['F01'],
      suites: { unit: 'connectors', proof: { kind: 'integration', path: 'server/src/sections/connectors/test/contract' } },
    }),
    section('sync', { tier: 3, dependsOn: ['connectors', 'credentials', 'storage'], epics: ['F01'] }),
    section('service', {
      tier: 7,
      dependsOn: ['storage', 'credentials', 'connectors', 'sync'],
      epics: ['F00', 'F13'],
    }),
    section('theming', { tier: 'web', dependsOn: ['shared'], epics: ['F16'] }),
  );

  it('passes when the manifest matches the table', () => {
    expect(checkAgainstArchitecture(matching, rows)).toEqual([]);
  });

  it('names a section missing from the manifest and one missing from the table', () => {
    const fewer = manifest(...matching.sections.filter((s) => s.id !== 'sync'), section('extra'));
    const text = checkAgainstArchitecture(fewer, rows).join('\n');
    expect(text).toMatch(/section "sync" is in docs\/architecture\/sections\/ but not in sections\.json/);
    expect(text).toMatch(/section "extra" is in sections\.json but not in the Sections table/);
  });

  it('names a tier mismatch with both values', () => {
    const wrong = manifest(...matching.sections.map((s) => (s.id === 'sync' ? { ...s, tier: 4 as const } : s)));
    expect(checkAgainstArchitecture(wrong, rows).join('\n')).toMatch(/section "sync": tier is 4 in sections\.json but 3 in docs\/architecture\/sections\//);
  });

  it('names extra and missing dependencies', () => {
    const wrong = manifest(...matching.sections.map((s) => (s.id === 'sync' ? { ...s, dependsOn: ['connectors', 'credentials', 'settings'] } : s)));
    const text = checkAgainstArchitecture(wrong, rows).join('\n');
    expect(text).toMatch(/section "sync": dependsOn has "settings", which the table does not list/);
    expect(text).toMatch(/section "sync": dependsOn lacks "storage", which the table lists/);
  });

  it('expands "every section" to every numbered-tier section except itself', () => {
    const wrong = manifest(...matching.sections.map((s) => (s.id === 'service' ? { ...s, dependsOn: ['storage'] } : s)));
    expect(checkAgainstArchitecture(wrong, rows).join('\n')).toMatch(/section "service": dependsOn lacks "sync"/);
  });

  it('names epic, namespace and proof-suite mismatches', () => {
    const wrong = manifest(
      ...matching.sections.map((s) =>
        s.id === 'storage'
          ? { ...s, epics: ['F13'], namespace: 'prdash:store', suites: { unit: 'storage', proof: { kind: 'e2e' as const, path: 'e2e/other' } } }
          : s,
      ),
    );
    const text = checkAgainstArchitecture(wrong, rows).join('\n');
    expect(text).toMatch(/section "storage": epics lack "F00"/);
    expect(text).toMatch(/section "storage": namespace is "prdash:store", expected "prdash:storage"/);
    expect(text).toMatch(/section "storage": proof suite is "e2e\/other" in sections\.json but "e2e\/storage" in docs\/architecture\/sections\//);
  });

  it('names a namespace that differs from the table, and a table cell that is empty', () => {
    const differs = parseArchitectureTable(`## Sections\n\n${TABLE.replace('prdash:sync`', 'prdash:sync-engine`')}`);
    expect(checkAgainstArchitecture(matching, differs).join('\n')).toMatch(
      /section "sync": namespace is "prdash:sync" in sections\.json but "prdash:sync-engine" in docs\/architecture\/sections\//,
    );
    const empty = parseArchitectureTable(`## Sections\n\n${TABLE.replace('| Polling |', '|  |')}`);
    expect(checkAgainstArchitecture(matching, empty).join('\n')).toMatch(
      /section "sync": the "Responsibility" cell is empty in docs\/architecture\/sections\/\. Fix: fill it in/,
    );
  });

  it('names an integration proof where the table says e2e', () => {
    const wrong = manifest(
      ...matching.sections.map((s) => (s.id === 'sync' ? { ...s, suites: { unit: 'sync', proof: { kind: 'integration' as const, path: 'x' } } } : s)),
    );
    expect(checkAgainstArchitecture(wrong, rows).join('\n')).toMatch(/section "sync": proof suite is integration in sections\.json but "e2e\/sync" in docs\/architecture\/sections\//);
  });
});

describe('the repository', () => {
  it('has a sections.json that passes every check against the per-section files in docs/architecture/sections', () => {
    const problems = checkSections({
      manifest: JSON.parse(read('sections.json')) as Manifest,
      schema: JSON.parse(read('scripts/schema/sections.schema.json')) as Parameters<typeof checkSchema>[1],
      architecture: combineSectionFiles(Object.fromEntries(readdirSync(new URL('../../docs/architecture/sections/', import.meta.url)).map((f) => [f, read(`docs/architecture/sections/${f}`)]))),
    });
    expect(problems).toEqual([]);
  });

  it('declares the sections of ADR-0007 and the web ui section of ADR-0023', () => {
    const m = JSON.parse(read('sections.json')) as Manifest;
    expect(m.sections).toHaveLength(23);
    expect(m.sections.filter((s) => s.tier === 'web').map((s) => s.id).sort()).toEqual(['shell', 'theming', 'ui']);
  });
});

describe('combineSectionFiles', () => {
  const head = '| Tier | Section |\n|---|---|';
  it('makes one table from the per-section files, ignoring their prose', () => {
    const table = combineSectionFiles({ 'b.md': `# b\n\nprose\n\n${head}\n| 2 | \`b\` |\n`, 'a.md': `# a\n\n${head}\n| 1 | \`a\` |\n` });
    expect(table).toBe(`## Sections\n\n${head}\n| 1 | \`a\` |\n| 2 | \`b\` |\n`);
  });
});

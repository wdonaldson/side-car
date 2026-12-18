import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkAdrs, parseAdr, parseReadmeTable, type AdrInput } from '../check-adrs.js';

const adrText = (n: string, over: { status?: string; consequences?: string | null; alternatives?: string | null; title?: string } = {}): string => {
  const lines = [
    `# ${over.title ?? `${n}: Something`}`,
    '',
    `- Status: ${over.status ?? '**Accepted** (owner, 2026-12-16)'}`,
    '- Date: 2026-12-16',
    '',
    '## Context',
    '',
    'Why.',
    '',
    '## Decision',
    '',
    'What.',
    '',
  ];
  if (over.consequences !== null) lines.push('## Consequences', '', over.consequences ?? '- It is easier.', '');
  if (over.alternatives !== null) lines.push('## Alternatives considered', '', over.alternatives ?? '| Option | Why it lost |\n|---|---|\n| A | B |', '');
  return lines.join('\n');
};

const readmeText = (rows: [string, string][]): string =>
  [
    '# Architecture decision records',
    '',
    '| ADR | Decision | Status |',
    '|---|---|---|',
    ...rows.map(([n, status]) => `| [${n}](${n}-thing.md) | A decision | ${status} |`),
    '',
    'Template: copy [0000-template.md](0000-template.md).',
  ].join('\n');

const input = (rows: [string, string][], files: Record<string, string>, extra: string[] = []): AdrInput => ({
  readme: readmeText(rows),
  files,
  directory: [...Object.keys(files), '0000-template.md', 'README.md', ...extra],
});

const good = (): AdrInput =>
  input(
    [
      ['0001', 'Accepted'],
      ['0002', 'Accepted (amended by 0003)'],
    ],
    { '0001-thing.md': adrText('0001'), '0002-thing.md': adrText('0002') },
  );

describe('parseReadmeTable', () => {
  it('reads number, file, decision and status of each row', () => {
    const rows = parseReadmeTable(readmeText([['0001', 'Accepted'], ['0002', 'Accepted (amended by 0003)']]));
    expect(rows).toEqual([
      { number: '0001', file: '0001-thing.md', decision: 'A decision', status: 'Accepted' },
      { number: '0002', file: '0002-thing.md', decision: 'A decision', status: 'Accepted (amended by 0003)' },
    ]);
  });

  it('ignores other tables and the template link', () => {
    expect(parseReadmeTable(`${readmeText([['0001', 'Accepted']])}\n\n| a | b |\n|---|---|\n| [x](y.md) | z |\n`)).toHaveLength(1);
  });

  it('throws when there is no ADR table', () => {
    expect(() => parseReadmeTable('# nothing')).toThrow(/ADR table/);
  });
});

describe('parseAdr', () => {
  it('reads the title number, the status line and the first word of the status', () => {
    const adr = parseAdr(adrText('0007', { status: 'Accepted. Amended by [ADR-0016](0016-x.md)' }));
    expect(adr.number).toBe('0007');
    expect(adr.statusLine).toBe('Accepted. Amended by [ADR-0016](0016-x.md)');
    expect(adr.status).toBe('Accepted');
  });

  it('strips bold from the status', () => {
    expect(parseAdr(adrText('0007', { status: '**Accepted** (owner)' })).status).toBe('Accepted');
  });

  it('returns no status for an unknown word or a missing line', () => {
    expect(parseAdr(adrText('0007', { status: 'Maybe' })).status).toBeUndefined();
    expect(parseAdr('# 0007: x\n\n## Context\n').statusLine).toBeUndefined();
  });

  it('finds the Consequences and Alternatives sections and whether each has a body', () => {
    const adr = parseAdr(adrText('0007'));
    expect(adr.consequences).toBe(true);
    expect(adr.alternatives).toBe(true);
    const empty = parseAdr(adrText('0007', { consequences: '', alternatives: null }));
    expect(empty.consequences).toBe(false);
    expect(empty.alternatives).toBeUndefined();
  });

  it('does not take a heading inside a code fence', () => {
    const adr = parseAdr('# 0007: x\n\n- Status: Accepted\n\n```md\n## Consequences\nbody\n```\n');
    expect(adr.consequences).toBeUndefined();
  });
});

describe('checkAdrs', () => {
  it('passes when every ADR is listed, accepted and complete', () => {
    expect(checkAdrs(good())).toEqual([]);
  });

  it('requires ADR-0001, the tech stack, to be listed and not Proposed @AC-F00-3.2', () => {
    const proposed = input(
      [['0001', 'Proposed']],
      { '0001-thing.md': adrText('0001', { status: 'Proposed, see [#17](https://example.test/17)' }) },
    );
    expect(checkAdrs(proposed)).toEqual([expect.stringContaining('ADR-0001 (docs/adr/0001-thing.md) is Proposed, but the scaffold waits for the tech stack to be Accepted (AC-F00-3.2)')]);
    const missing = input([['0002', 'Accepted']], { '0002-thing.md': adrText('0002') });
    expect(checkAdrs(missing)).toEqual([expect.stringContaining('ADR-0001 (the tech stack) is not listed')]);
    const superseded = input(
      [['0001', 'Superseded by 0002'], ['0002', 'Accepted']],
      { '0001-thing.md': adrText('0001', { status: 'Superseded by [ADR-0002](0002-thing.md)' }), '0002-thing.md': adrText('0002') },
    );
    expect(checkAdrs(superseded)).toEqual([]);
  });

  it('names a listed ADR whose file does not exist', () => {
    const i = good();
    delete i.files['0002-thing.md'];
    const problems = checkAdrs(i);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/ADR-0002 is listed in docs\/adr\/README\.md but docs\/adr\/0002-thing\.md does not exist/);
    expect(problems[0]).toMatch(/Fix:/);
  });

  it('names an ADR file that the README does not list', () => {
    const i = good();
    i.files['0003-extra.md'] = adrText('0003');
    i.directory.push('0003-extra.md');
    const problems = checkAdrs(i);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/docs\/adr\/0003-extra\.md is not listed in docs\/adr\/README\.md/);
  });

  it('names a missing Alternatives section and a missing Consequences section', () => {
    const i = good();
    i.files['0001-thing.md'] = adrText('0001', { alternatives: null });
    i.files['0002-thing.md'] = adrText('0002', { consequences: null });
    const text = checkAdrs(i).join('\n');
    expect(text).toMatch(/ADR-0001 .*no "## Alternatives considered" section/);
    expect(text).toMatch(/ADR-0002 .*no "## Consequences" section/);
    expect(text).toMatch(/0000-template\.md/);
  });

  it('names an empty section', () => {
    const i = good();
    i.files['0001-thing.md'] = adrText('0001', { alternatives: '' });
    expect(checkAdrs(i)[0]).toMatch(/ADR-0001 .*"## Alternatives considered" section is empty/);
  });

  it('rejects a status that is not Accepted, Superseded or Proposed', () => {
    const i = good();
    i.files['0001-thing.md'] = adrText('0001', { status: 'Maybe later' });
    expect(checkAdrs(i)[0]).toMatch(/ADR-0001 .*status "Maybe later" is not Accepted, Superseded or Proposed/);
  });

  it('rejects a missing status line', () => {
    const i = good();
    i.files['0001-thing.md'] = adrText('0001').replace(/^- Status:.*\n/m, '');
    expect(checkAdrs(i)[0]).toMatch(/ADR-0001 .*no "- Status:" line/);
  });

  it('requires Proposed to link its decision', () => {
    const i = input([['0001', 'Accepted'], ['0003', 'Proposed']], { '0001-thing.md': adrText('0001'), '0003-thing.md': adrText('0003', { status: 'Proposed' }) });
    expect(checkAdrs(i)[0]).toMatch(/ADR-0003 is Proposed but its status line links no decision/);
    const linked = input([['0001', 'Accepted'], ['0003', 'Proposed']], {
      '0001-thing.md': adrText('0001'),
      '0003-thing.md': adrText('0003', { status: 'Proposed; decision [owner decision 4](../../specs/000-architecture-foundation/owner-decisions.md)' }),
    });
    expect(checkAdrs(linked)).toEqual([]);
  });

  it('requires Superseded to name an ADR that exists', () => {
    const none = input([['0001', 'Superseded']], { '0001-thing.md': adrText('0001', { status: 'Superseded' }) });
    expect(checkAdrs(none)[0]).toMatch(/ADR-0001 is Superseded but its status line does not say which ADR supersedes it/);
    const missing = input([['0001', 'Superseded by 0009']], { '0001-thing.md': adrText('0001', { status: 'Superseded by [ADR-0009](0009-thing.md)' }) });
    expect(checkAdrs(missing)[0]).toMatch(/ADR-0001 .*superseded by ADR-0009, which is not listed/);
    const ok = input(
      [['0001', 'Superseded by 0002'], ['0002', 'Accepted']],
      { '0001-thing.md': adrText('0001', { status: 'Superseded by [ADR-0002](0002-thing.md)' }), '0002-thing.md': adrText('0002') },
    );
    expect(checkAdrs(ok)).toEqual([]);
  });

  it('requires the README status to agree with the file', () => {
    const i = good();
    i.files['0002-thing.md'] = adrText('0002', { status: 'Proposed; [owner decision](../../specs/x.md)' });
    expect(checkAdrs(i)[0]).toMatch(/ADR-0002: docs\/adr\/README\.md says Accepted but the file says Proposed/);
  });

  it('requires the title number to match the file number', () => {
    const i = good();
    i.files['0001-thing.md'] = adrText('0001', { title: '0009: Wrong' });
    expect(checkAdrs(i)[0]).toMatch(/ADR-0001: the title says 0009/);
  });
});

describe('the repository', () => {
  const dir = new URL('../../docs/adr/', import.meta.url);
  const files: Record<string, string> = {};
  for (const name of readdirSync(dir)) if (/^\d{4}-.*\.md$/.test(name)) files[name] = readFileSync(new URL(name, dir), 'utf8');

  it('lists every ADR file (at least the first 25) and every one passes', () => {
    const readme = readFileSync(new URL('README.md', dir), 'utf8');
    // The count is the number of files, so a new ADR does not edit this test (ADR-0025).
    expect(parseReadmeTable(readme)).toHaveLength(Object.keys(files).filter((n) => !n.startsWith('0000-')).length);
    expect(parseReadmeTable(readme).length).toBeGreaterThanOrEqual(25);
    expect(checkAdrs({ readme, files, directory: readdirSync(dir) })).toEqual([]);
  });
});

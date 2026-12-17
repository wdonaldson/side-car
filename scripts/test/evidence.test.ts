import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evidenceBlock, main, readManifest, type ShotEntry } from '../evidence.js';
import { FEATURE, main as shotsSpec, visualsFolder } from '../shots-spec.js';

const e = (ac: string, name: string, viewport: string, project = `shell-${viewport}`): ShotEntry => ({ ac, name, viewport, project, test: 't', file: `${ac || 'no-ac'}--${name}--${project}.jpg` });

describe('npm run evidence', () => {
  const entries = [
    e('AC-F02-1.1', 'queue', 'desktop'),
    e('AC-F02-1.1', 'queue', 'phone'),
    e('AC-F02-1.1', 'queue', 'tablet'),
    e('AC-F02-1.1', 'why', 'desktop'),
    e('AC-F02-1.4', 'ties', 'desktop'),
    e('', 'loose', 'phone'),
    e('AC-F02-10.1', 'late', 'desktop'),
  ];
  const block = evidenceBlock(entries, 'reports/evidence');

  it('groups the shots by AC, in AC order with numbers compared as numbers, and the untied ones last', () => {
    const heads = [...block.matchAll(/^### (.*)$/gm)].map((m) => m[1]);
    expect(heads).toEqual(['AC-F02-1.1', 'AC-F02-1.4', 'AC-F02-10.1', 'Not tied to an AC']);
  });
  it('has one row per shot with a column for each viewport, and says "none" where a viewport has no file', () => {
    expect(block).toMatch(/\| queue \| `AC-F02-1\.1--queue--shell-phone\.jpg` \| `AC-F02-1\.1--queue--shell-tablet\.jpg` \| `AC-F02-1\.1--queue--shell-desktop\.jpg` \|/);
    expect(block).toMatch(/\| why \| none \| none \| `AC-F02-1\.1--why--shell-desktop\.jpg` \|/);
  });
  it('lists the files of every browser project that ran', () => {
    const two = evidenceBlock([e('AC-F02-1.1', 'queue', 'desktop', 'shell-desktop'), e('AC-F02-1.1', 'queue', 'desktop', 'shell-desktop-firefox')]);
    expect(two).toContain('`AC-F02-1.1--queue--shell-desktop.jpg`<br>`AC-F02-1.1--queue--shell-desktop-firefox.jpg`');
  });
  it('says what to run when there are no shots', () => {
    expect(evidenceBlock([], 'reports/evidence')).toMatch(/Run the tests with PRDASH_EVIDENCE=1/);
  });

  it('reads the manifest a run wrote and writes EVIDENCE.md, and exits 1 when there is nothing', () => {
    const root = mkdtempSync(join(tmpdir(), 'prdash-evidence-'));
    try {
      const dir = join(root, 'reports/evidence');
      expect(main(['reports/evidence'], `${root}/`)).toBe(1);
      mkdirSync(join(dir, '.shots'), { recursive: true });
      for (const x of entries) writeFileSync(join(dir, '.shots', `${x.file}.json`), `${JSON.stringify(x)}\n`);
      expect(readManifest(dir)).toHaveLength(entries.length);
      expect(main(['reports/evidence'], `${root}/`)).toBe(0);
      expect(readFileSync(join(dir, 'EVIDENCE.md'), 'utf8')).toContain('### AC-F02-1.1');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('npm run shots:spec', () => {
  it('takes a feature id, and finds its docs/visuals folder', () => {
    expect(FEATURE.test('F02')).toBe(true);
    expect(FEATURE.test('02')).toBe(false);
    expect(FEATURE.test('F2')).toBe(false);
    expect(visualsFolder('F02', ['F01-sources-and-sync', 'F02-full-queue-and-ranking', 'F20-x'])).toBe('F02-full-queue-and-ranking');
    expect(visualsFolder('F03', ['F01-sources-and-sync'])).toBeUndefined();
  });
  it('refuses a missing or malformed feature, and a feature with no folder, without running anything', () => {
    const root = mkdtempSync(join(tmpdir(), 'prdash-shots-'));
    try {
      expect(shotsSpec([], `${root}/`)).toBe(2);
      expect(shotsSpec(['queue'], `${root}/`)).toBe(2);
      expect(shotsSpec(['F02'], `${root}/`)).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the shot helper\'s settings (e2e/support/shots.ts)', () => {
  it('reads the evidence folder: off by default, reports/evidence for 1, or the folder given', async () => {
    const { evidenceDir } = await import('../lib/shots.js');
    expect(evidenceDir({})).toBeUndefined();
    expect(evidenceDir({ PRDASH_EVIDENCE: '' })).toBeUndefined();
    expect(evidenceDir({ PRDASH_EVIDENCE: '0' })).toBeUndefined();
    expect(evidenceDir({ PRDASH_EVIDENCE: '1' })).toBe('reports/evidence');
    expect(evidenceDir({ PRDASH_EVIDENCE: 'out/shots' })).toBe('out/shots');
  });
  it('names a spec visual as the desktop shot plain and the others with their viewport, and reads the viewport from a project name', async () => {
    const { specShotName, viewportOf } = await import('../lib/shots.js');
    expect(specShotName('queue-why-ranked', 'desktop')).toBe('queue-why-ranked.png');
    expect(specShotName('history', 'phone')).toBe('history-phone.png');
    expect(viewportOf('shell-tablet')).toBe('tablet');
    expect(viewportOf('storage-phone-firefox')).toBe('phone');
    expect(viewportOf('service-desktop')).toBe('desktop');
  });
  it('finds the docs/visuals folder of the feature in PRDASH_SHOTS_SPEC, or nothing', async () => {
    const { specDir } = await import('../lib/shots.js');
    const root = mkdtempSync(join(tmpdir(), 'prdash-specdir-'));
    try {
      mkdirSync(join(root, 'docs/visuals/F02-full-queue-and-ranking'), { recursive: true });
      expect(specDir({ PRDASH_SHOTS_SPEC: 'F02' }, root)).toBe(join(root, 'docs/visuals/F02-full-queue-and-ranking'));
      expect(specDir({ PRDASH_SHOTS_SPEC: 'F03' }, root)).toBeUndefined();
      expect(specDir({}, root)).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

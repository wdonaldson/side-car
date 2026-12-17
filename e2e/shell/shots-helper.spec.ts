import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { MANIFEST_DIR, shot } from '../support/shots.js';

// The shared shot helper (F00 T076, #332): it writes nothing unless evidence is on, and when it is on it writes the picture
// and one manifest entry that says which AC the picture proves and at which viewport.

test.describe('the shot helper', () => {
  test('writes the picture and its manifest entry, named for the AC, the shot and the project', async ({ page }, testInfo) => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-shot-'));
    const before = process.env['PRDASH_EVIDENCE'];
    process.env['PRDASH_EVIDENCE'] = dir;
    try {
      await page.setContent('<main><h1>Queue</h1></main>');
      await shot(page, testInfo, 'AC-F02-1.1', 'queue-top');
      const file = `AC-F02-1.1--queue-top--${testInfo.project.name}.jpg`;
      expect(existsSync(join(dir, file))).toBe(true);
      const entry = JSON.parse(readFileSync(join(dir, MANIFEST_DIR, `${file}.json`), 'utf8')) as Record<string, string>;
      expect(entry).toMatchObject({ ac: 'AC-F02-1.1', name: 'queue-top', project: testInfo.project.name, file });
      expect(['phone', 'tablet', 'desktop']).toContain(entry['viewport']);
    } finally {
      if (before === undefined) delete process.env['PRDASH_EVIDENCE'];
      else process.env['PRDASH_EVIDENCE'] = before;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a shot with no AC is kept apart, and nothing is written when evidence is off', async ({ page }, testInfo) => {
    const dir = mkdtempSync(join(tmpdir(), 'prdash-shot-'));
    const before = process.env['PRDASH_EVIDENCE'];
    try {
      await page.setContent('<main><h1>Queue</h1></main>');
      delete process.env['PRDASH_EVIDENCE'];
      await shot(page, testInfo, 'AC-F02-1.1', 'off');
      expect(readdirSync(dir)).toEqual([]);
      process.env['PRDASH_EVIDENCE'] = dir;
      await shot(page, testInfo, '', 'loose');
      expect(existsSync(join(dir, `no-ac--loose--${testInfo.project.name}.jpg`))).toBe(true);
    } finally {
      if (before === undefined) delete process.env['PRDASH_EVIDENCE'];
      else process.env['PRDASH_EVIDENCE'] = before;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

// One screenshot per story tagged `snapshot`, per viewport and theme. Needs the static Storybook build
// (`npm run build-storybook`); `npm run test:visual` does that first.
const index = fileURLToPath(new URL('../dist/storybook/index.json', import.meta.url));
if (!existsSync(index)) throw new Error('Build Storybook first: npm run build-storybook (npm run test:visual does it for you).');

interface Entry {
  id: string;
  type: string;
  tags?: string[];
}
const stories = Object.values((JSON.parse(readFileSync(index, 'utf8')) as { entries: Record<string, Entry> }).entries).filter(
  (e) => e.type === 'story' && e.tags?.includes('snapshot') === true,
);

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;
const THEMES = ['light', 'dark'] as const;

test('the snapshot set is not empty', () => {
  expect(stories.length).toBeGreaterThan(0);
});

for (const story of stories) {
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      test(`${story.id} at ${vp.name}, ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(`/iframe.html?id=${story.id}&viewMode=story&globals=theme:${theme}`);
        await page.waitForSelector('body.sb-show-main');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(500); // the play function (opening a menu, say) has finished
        await expect(page).toHaveScreenshot(`${story.id}--${vp.name}-${theme}.png`);
      });
    }
  }
}

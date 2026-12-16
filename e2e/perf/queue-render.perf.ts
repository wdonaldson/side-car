import { expect, test } from '@playwright/test';
import { limitOf, median, percentile } from './budget.js';

// perf:queue-render (AC-F00-6.2): with 500 pull requests in the queue, a change the user makes (moving the selection,
// which re-renders the list) reaches the next paint in under 100 ms. The page is the layout-primitive harness
// (CardList inside SplitView), `?cards=500`; the browser is the real one, so style and layout count. Run by
// `npm run perf`, not by ci.

const token = process.env.PRDASH_TOKEN ?? 'perf-launch-token';
const CARDS = process.env.PRDASH_PERF_CARDS ?? '500';
const EXPECTED = CARDS === '500' ? 500 : undefined;
const STEPS = 20;

test('queue re-render, 500 PRs', async ({ page }) => {
  await page.goto(`/__dev/primitives/?token=${token}&cards=${CARDS}`);
  const options = page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option');
  await expect(options.first()).toBeVisible();
  const count = await options.count();
  test.skip(EXPECTED !== undefined && count !== EXPECTED, `the harness renders ${count} cards, not ${EXPECTED}: it needs the ?cards=500 sample (web/src/shell/sample)`);

  await options.first().focus();
  // Each step: press j (select the next card, re-render the list), and stop the clock at the first frame painted after
  // the new selection is in the DOM. The first card is only focused, so step n selects card n.
  const times = await page.evaluate(async (steps) => {
    const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
    const out: number[] = [];
    for (let i = 1; i <= steps; i += 1) {
      const t0 = performance.now();
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true }));
      while (document.querySelector('[role="option"][aria-selected="true"]')?.getAttribute('data-index') !== String(i)) {
        if (performance.now() - t0 > 5000) throw new Error(`card ${i} was not selected within 5 s`);
        await frame();
      }
      await frame();
      out.push(performance.now() - t0);
    }
    return out;
  }, STEPS);

  const limit = limitOf('queue-render');
  const med = median(times);
  console.log(`perf:queue-render ${count} cards: median ${med.toFixed(1)} ms, p95 ${percentile(times, 95).toFixed(1)} ms, max ${Math.max(...times).toFixed(1)} ms (limit ${limit} ms)`);
  expect(times).toHaveLength(STEPS);
  // The work was real: the selection moved down the list, one card per step.
  await expect(options.nth(STEPS)).toHaveAttribute('aria-selected', 'true');
  expect(med).toBeLessThan(limit);
});

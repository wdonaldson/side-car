import { expect, test, type Page } from '@playwright/test';
import { limitOf, median, percentile } from './budget.js';

// perf:queue-screen (@AC-F02-5.1, F02 plan D11, T019): with 500 PRs, the queue re-renders after new data in under 100 ms on a
// 2020-era laptop.
//
// How it is measured: the real Full queue screen (QueueScreen, QueueCard, CardList) in Chrome, against a stubbed
// `GET /api/v1/queue` that answers with 500 fictional PRs and changes a few of them on every read, as a sync does. The
// 2020-era laptop is Chrome's CPU throttle at 4x (Emulation.setCPUThrottlingRate), the usual stand-in for a mid-range
// laptop. With the keyboard resting on a card, a change of address makes the screen read again; the clock runs from the
// moment the new data is in memory (the reply body read) to the first frame painted after the new rows are in the DOM, so it
// counts parsing and checking the reply, React's work, style and layout. It does not count the stubbed read itself: the
// test's own route answers through Playwright and Node, which is not the app and added about 50 ms, unthrottled, on a CI
// runner. The time from the address change is printed too ("with the read"). The median of 10 reads is the number; the p95
// and the max are printed. Where: `npm run perf` (the `perf
// budgets` CI job, on push to main and on `approved-for-ci`), never `npm run ci` or the normal e2e run, because a wall-clock
// timing on a shared runner must not block a PR. The normal e2e run keeps a non-timing check that 500 rows render
// (e2e/ranking/queue.spec.ts). The limit is the `queue-screen` budget in docs/architecture/budgets.json.
// That keyboard focus survives a re-render is proved where it is decided, in the CardList component test
// (`@AC-F02-5.1` in web/src/ui/CardList.test.tsx): the list keys its options, so React keeps the focused element.
test.use({ reducedMotion: 'reduce' });

const token = process.env.PRDASH_TOKEN ?? 'perf-launch-token';
const ROWS = 500;
const THROTTLE = 4;
const READS = 10;

interface Item {
  prKey: string;
  number: number;
  title: string;
  score: number;
  factors: { label: string; points: number }[];
  [k: string]: unknown;
}

/** 500 PRs made from the dev fixture's first answer: each a copy with its own key, number, title and score. */
async function stub500(page: Page): Promise<void> {
  let template: Item[] | undefined;
  let generation = 0;
  await page.route('**/api/v1/queue?*', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { items: Item[]; views: { id: string; count: number }[] };
    template ??= body.items;
    generation += 1;
    const items = Array.from({ length: ROWS }, (_, i) => {
      const base = template?.[i % (template?.length ?? 1)] as Item;
      // A sync changes a few PRs and leaves the rest as they were: the first (the marker the clock waits for) and four others.
      const changed = i === 0 || i === (generation * 37) % ROWS || i === (generation * 101) % ROWS || i === (generation * 211) % ROWS || i === (generation * 307) % ROWS;
      const score = 1000 - i + (changed ? generation : 0);
      return { ...base, prKey: `perf:${String(i)}`, number: 1000 + i, title: `${base.title} (${String(i)})`, score, factors: [{ label: 'Perf fixture', points: score }] };
    });
    await route.fulfill({ response: res, json: { ...body, items, total: ROWS, all: ROWS, views: body.views.map((v) => ({ ...v, count: ROWS })) } });
  });
}

test('queue screen re-render, 500 PRs, 4x CPU throttle: @AC-F02-5.1 500 PRs re-render after new data in under 100 ms at a 4x CPU throttle', async ({ page }) => {
  test.setTimeout(120_000);
  await stub500(page);
  await page.goto(`/?token=${token}#tab=queue&view=all`);
  const options = page.getByRole('listbox', { name: 'Pull requests' }).getByRole('option');
  await expect(options.first()).toBeVisible();
  await expect(options).toHaveCount(ROWS);

  // The keyboard rests on a card while the new data arrives.
  await options.nth(2).focus();

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });

  const { times, withRead } = await page.evaluate(async (reads) => {
    // The moment the new data is in memory: the body of a queue reply has been read.
    const clock = window as unknown as { __arrived: number };
    const readText = Response.prototype.text;
    Response.prototype.text = async function patched(this: Response): Promise<string> {
      const body = await readText.call(this);
      if (this.url.includes('/api/v1/queue')) clock.__arrived = performance.now();
      return body;
    };
    const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
    const firstScore = (): string => document.querySelector('[role="option"] .queue-card__score strong')?.textContent ?? '';
    const out: number[] = [];
    const total: number[] = [];
    const risks = ['low', 'medium'];
    for (let i = 0; i < reads; i += 1) {
      const before = firstScore();
      const t0 = performance.now();
      // New data arrives while the focus rests on a card: the address changes, the screen reads again.
      window.location.hash = `#tab=queue&view=all&risk=${risks[i % 2] as string}`;
      while (firstScore() === before) {
        if (performance.now() - t0 > 10_000) throw new Error('the new rows did not arrive within 10 s');
        await frame();
      }
      await frame();
      const painted = performance.now();
      total.push(painted - t0);
      out.push(painted - clock.__arrived);
    }
    Response.prototype.text = readText;
    return { times: out, withRead: total };
  }, READS);

  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const limit = limitOf('queue-screen');
  const med = median(times);
  console.log(`perf:queue-screen ${String(ROWS)} rows, ${String(THROTTLE)}x CPU throttle: median ${med.toFixed(1)} ms, p95 ${percentile(times, 95).toFixed(1)} ms, max ${Math.max(...times).toFixed(1)} ms (limit ${String(limit)} ms); with the stubbed read: median ${median(withRead).toFixed(1)} ms`);
  expect(times).toHaveLength(READS);
  expect(med).toBeLessThan(limit);
});

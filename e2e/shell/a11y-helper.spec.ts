import { expect, test } from '@playwright/test';
import { axeViolations, expectAccessible, keyboardProblems, keyboardReach, labelProblems } from '../support/a11y.js';

// The shared accessibility helper (F00 T051, #227), proved on small pages of its own: it passes a page that is right and
// names what is wrong on one that is not, so a section's suite that uses it can be trusted when it passes.

const good = `
  <main>
    <h1>Queue</h1>
    <button>Review</button>
    <label>Search <input type="text"></label>
    <a href="#x">Open in source</a>
    <ul role="listbox" aria-label="Pull requests"><li role="option" tabindex="-1" aria-selected="false">One</li></ul>
    <button style="display:none">Hidden</button>
    <button disabled>Disabled</button>
  </main>`;

test.describe('the accessibility helper', () => {
  test('passes a page with names, labels and reachable controls', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'WebKit does not Tab to links by default on macOS');
    await page.setContent(`<html lang="en"><head><title>t</title></head><body>${good}</body></html>`);
    await expectAccessible(page, 'a good page');
    const r = await keyboardReach(page);
    expect(r).toMatchObject({ candidates: 3, unreached: [], trapped: undefined, clickableOnly: [] }); // button, input, link; the rest are out on purpose
  });

  test('names a control with no accessible name, by selector', async ({ page }) => {
    await page.setContent('<html lang="en"><head><title>t</title></head><body><main><button id="bare"><svg width="10" height="10"></svg></button><input id="bareinput" type="text"></main></body></html>');
    const names = await labelProblems(page);
    expect(names.join('\n')).toMatch(/button-name: #bare/);
    expect(names.join('\n')).toMatch(/label: #bareinput/);
    expect((await axeViolations(page)).length).toBeGreaterThan(0);
  });

  // WebKit, like Safari, does not Tab to a bare <button>. The app gives its controls a managed tab order (F18 T031); these
  // fixtures say `tabindex="0"` on the controls Tab is meant to reach, so the helper is tested on what it judges, not on the browser's default.
  test('says which control Tab never reaches, and which one only a mouse can use', async ({ page }) => {
    await page.setContent(`<html lang="en"><head><title>t</title></head><body><main>
      <button id="ok" tabindex="0">Fine</button>
      <div id="fake" style="cursor:pointer" role="presentation">Click me, mouse only</div>
      <button id="hidden-from-tab" tabindex="-1">Reach me another way</button>
    </main></body></html>`);
    const problems = await keyboardProblems(page);
    expect(problems).toEqual([expect.stringMatching(/div#fake "Click me, mouse only" looks clickable but cannot take keyboard focus/)]);
  });

  test('finds a control that Tab skips because a script hands focus away, and says it is trapped', async ({ page }) => {
    await page.setContent(`<html lang="en"><head><title>t</title></head><body><main>
      <button id="a" tabindex="0">First</button><button id="b" tabindex="0">Second</button><button id="c" tabindex="0">Third</button>
    </main><script>document.getElementById('b').addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); } });</script></body></html>`);
    const problems = await keyboardProblems(page);
    expect(problems.join('\n')).toMatch(/Tab is trapped on button#b "Second"/);
    expect(problems.join('\n')).toMatch(/Tab never reaches button#c "Third"/);
  });

  test('can be limited to an overlay, and an exception has to say why it is one', async ({ page }) => {
    await page.setContent(`<html lang="en"><head><title>t</title></head><body><main><button id="bad"><svg width="9" height="9"></svg></button></main>
      <div role="dialog" aria-label="Keys"><button>Close</button></div></body></html>`);
    expect(await labelProblems(page, { within: '[role="dialog"]' })).toEqual([]);
    expect(await labelProblems(page, { exclude: [{ selector: '#bad', why: 'a third-party widget' }] })).toEqual([]);
    expect((await labelProblems(page)).length).toBe(1);
  });
});

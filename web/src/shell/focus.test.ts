// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { focusableIn, trapTarget } from './focus.js';

function build(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

describe('focusableIn', () => {
  it('lists tabbable elements in order and skips disabled, hidden, inert and tabindex=-1', () => {
    const root = build(`
      <button id="a">a</button>
      <button id="b" disabled>b</button>
      <a id="c" href="#x">c</a>
      <input id="d" />
      <input id="e" type="hidden" />
      <div id="f" tabindex="0">f</div>
      <div id="g" tabindex="-1">g</div>
      <div hidden><button id="h">h</button></div>
      <div inert><button id="i">i</button></div>
      <textarea id="j"></textarea>`);
    expect(focusableIn(root).map((e) => e.id)).toEqual(['a', 'c', 'd', 'f', 'j']);
  });
});

describe('trapTarget', () => {
  const root = build('<button id="x1">1</button><button id="x2">2</button><button id="x3">3</button>');
  const [a, , c] = focusableIn(root) as [HTMLElement, HTMLElement, HTMLElement];

  it('wraps Tab from the last element to the first', () => {
    expect(trapTarget(root, c, false)).toBe(a);
  });

  it('wraps Shift+Tab from the first element to the last', () => {
    expect(trapTarget(root, a, true)).toBe(c);
  });

  it('leaves Tab inside the container to the browser', () => {
    expect(trapTarget(root, a, false)).toBeNull();
    expect(trapTarget(root, c, true)).toBeNull();
  });

  it('pulls focus back in when it is outside the container', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    expect(trapTarget(root, outside, false)).toBe(a);
    expect(trapTarget(root, outside, true)).toBe(c);
  });

  it('with nothing focusable, keeps focus on the container itself', () => {
    const empty = build('<p>text</p>');
    expect(trapTarget(empty, null, false)).toBe(empty);
  });
});

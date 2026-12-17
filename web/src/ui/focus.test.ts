// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { currentOpener, focusableIn, manageTabOrder, trapTarget } from "./focus.js";

function build(html: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

describe("focusableIn", () => {
  it("lists tabbable elements in order and skips disabled, hidden, inert and tabindex=-1", () => {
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
    expect(focusableIn(root).map((e) => e.id)).toEqual([
      "a",
      "c",
      "d",
      "f",
      "j",
    ]);
  });
});

describe("trapTarget", () => {
  const root = build(
    '<button id="x1">1</button><button id="x2">2</button><button id="x3">3</button>',
  );
  const [a, , c] = focusableIn(root) as [HTMLElement, HTMLElement, HTMLElement];

  it("wraps Tab from the last element to the first", () => {
    expect(trapTarget(root, c, false)).toBe(a);
  });

  it("wraps Shift+Tab from the first element to the last", () => {
    expect(trapTarget(root, a, true)).toBe(c);
  });

  it("steps to the next and previous element inside the container", () => {
    const b = focusableIn(root)[1] as HTMLElement;
    expect(trapTarget(root, a, false)).toBe(b);
    expect(trapTarget(root, c, true)).toBe(b);
    expect(trapTarget(root, b, false)).toBe(c);
    expect(trapTarget(root, b, true)).toBe(a);
  });

  it("pulls focus back in when it is outside the container", () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    expect(trapTarget(root, outside, false)).toBe(a);
    expect(trapTarget(root, outside, true)).toBe(c);
  });

  it("with nothing focusable, keeps focus on the container itself", () => {
    const empty = build("<p>text</p>");
    expect(trapTarget(empty, null, false)).toBe(empty);
  });
});

describe("currentOpener", () => {
  const press = (el: Element) =>
    el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  const none = () => {
    (document.activeElement as HTMLElement | null)?.blur();
    document.dispatchEvent(new Event("keydown"));
  };

  it("is the focused control when there is one", () => {
    const root = build(
      '<button id="o1">open</button><button id="o2">other</button>',
    );
    root.querySelector<HTMLElement>("#o1")?.focus();
    press(root.querySelector("#o2") as Element);
    expect(currentOpener()?.id).toBe("o1");
  });

  it("is the control just pressed when the browser left focus on the body (Safari does not focus a clicked button)", () => {
    const root = build('<button id="s1"><span id="s2">open</span></button>');
    none();
    press(root.querySelector("#s2") as Element);
    expect(document.activeElement).toBe(document.body);
    expect(currentOpener()?.id).toBe("s1");
  });

  it("is also the pressed control when the browser moved focus to a container instead (Safari focuses the main region)", () => {
    const root = build(
      '<main id="m1" tabindex="-1"><button id="m2">open</button></main>',
    );
    none();
    press(root.querySelector("#m2") as Element);
    root.querySelector<HTMLElement>("#m1")?.focus();
    expect(currentOpener()?.id).toBe("m2");
  });

  it("forgets a press once a key is pressed, focus moves, or the control is gone", () => {
    const root = build(
      '<button id="k1">a</button><button id="k2">b</button><p id="k3">text</p>',
    );
    none();
    press(root.querySelector("#k1") as Element);
    document.dispatchEvent(new Event("keydown"));
    expect(currentOpener()).toBe(document.body);
    press(root.querySelector("#k1") as Element);
    root.querySelector<HTMLElement>("#k2")?.focus();
    root.querySelector<HTMLElement>("#k2")?.blur();
    expect(currentOpener()).toBe(document.body);
    press(root.querySelector("#k1") as Element);
    press(root.querySelector("#k3") as Element);
    expect(currentOpener()).toBe(document.body);
    press(root.querySelector("#k1") as Element);
    root.querySelector("#k1")?.remove();
    expect(currentOpener()).toBe(document.body);
  });
});

describe("manageTabOrder", () => {
  const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));

  it("gives links, buttons and summaries an explicit tab stop, so Safari's Tab reaches them", () => {
    const root = build(
      '<a id="m1" href="#x">a</a><button id="m2">b</button><details><summary id="m3">s</summary></details><a id="m4">no href</a><button id="m5" disabled>d</button><button id="m6" tabindex="-1">roving</button><div id="m7" role="button">custom</div><p id="m8">text</p>',
    );
    const stop = manageTabOrder(root);
    const tab = (id: string) => root.querySelector(`#${id}`)?.getAttribute("tabindex") ?? null;
    expect(["m1", "m2", "m3"].map(tab)).toEqual(["0", "0", "0"]);
    // Not a control, disabled, or already managed (a roving tabindex of -1 stays out of the tab order).
    expect(["m4", "m5", "m6", "m8"].map(tab)).toEqual([null, null, "-1", null]);
    expect(tab("m7")).toBe("0");
    stop();
  });

  it("covers controls added later, including whole subtrees, until it is stopped", async () => {
    const root = build("<div id=\"host\"></div>");
    const stop = manageTabOrder(root);
    const host = root.querySelector("#host") as HTMLElement;
    host.innerHTML = '<section><button id="n1">a</button><a id="n2" href="#y">b</a></section>';
    await tick();
    expect(host.querySelector("#n1")?.getAttribute("tabindex")).toBe("0");
    expect(host.querySelector("#n2")?.getAttribute("tabindex")).toBe("0");
    stop();
    host.insertAdjacentHTML("beforeend", '<button id="n3">c</button>');
    await tick();
    expect(host.querySelector("#n3")?.hasAttribute("tabindex")).toBe(false);
  });

  it("covers a button enabled later and a link given its href later", async () => {
    const root = build('<button id="p1" disabled>a</button><a id="p2">b</a>');
    const stop = manageTabOrder(root);
    root.querySelector("#p1")?.removeAttribute("disabled");
    root.querySelector("#p2")?.setAttribute("href", "#q");
    await tick();
    expect(root.querySelector("#p1")?.getAttribute("tabindex")).toBe("0");
    expect(root.querySelector("#p2")?.getAttribute("tabindex")).toBe("0");
    stop();
  });

  it("does not change what focusableIn lists, so the sheet's trap order is the same", () => {
    const root = build('<button id="o1">1</button><a id="o2" href="#z">2</a><input id="o3" />');
    const before = focusableIn(root).map((e) => e.id);
    const stop = manageTabOrder(root);
    expect(focusableIn(root).map((e) => e.id)).toEqual(before);
    stop();
  });
});

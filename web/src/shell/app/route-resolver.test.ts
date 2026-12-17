import { describe, expect, it } from "vitest";
import { FOCUS } from "./routes.js";
import { prName, prRefOf, resolvePlace } from "./route-resolver.js";

const GH = "gh:github.com/acme/api#412";
const ADO = "ado:dev.azure.com/contoso/Payments/ledger!77";

describe("which places name a pull request", () => {
  it("reads the selection of the Full queue and the pr of any other place", () => {
    expect(prRefOf({ tab: "queue", params: { view: "all", sel: GH } })).toBe(
      GH,
    );
    expect(prRefOf({ tab: "health", params: { pr: ADO } })).toBe(ADO);
    expect(prRefOf({ tab: "queue", params: { view: "all" } })).toBeNull();
    expect(prRefOf({ tab: "settings", params: { sel: GH } })).toBeNull();
    expect(prRefOf(FOCUS)).toBeNull();
  });
});

describe("a place that no longer exists", () => {
  const place = {
    tab: "queue",
    params: { view: "stale", source: "ado", sel: GH },
  } as const;

  it("leaves a place alone when the pull request is open, or when nothing is known", () => {
    expect(resolvePlace(place, "open")).toEqual({ kind: "ok" });
    expect(resolvePlace(place, null)).toEqual({ kind: "ok" });
    expect(
      resolvePlace({ tab: "queue", params: { view: "all" } }, "closed"),
    ).toEqual({ kind: "ok" });
  });

  it("returns a pull request that was merged or closed meanwhile to its list, with the view and filters kept, and says so", () => {
    const r = resolvePlace(place, "closed");
    expect(r).toMatchObject({
      kind: "redirect",
      to: { tab: "queue", params: { view: "stale", source: "ado" } },
    });
    if (r.kind !== "redirect") throw new Error("expected a redirect");
    expect(r.note.title).toContain("acme/api#412");
    expect(r.note.title).toContain("no longer open");
    expect(r.note.hint).toMatch(/merged or closed/);
  });

  it("sends a pull request named from another screen to the Full queue", () => {
    const r = resolvePlace({ tab: "health", params: { pr: ADO } }, "closed");
    expect(r).toMatchObject({
      kind: "redirect",
      to: { tab: "queue", params: {} },
    });
  });
});

describe("a deep link to a pull request the user cannot see", () => {
  it("opens Focus and says why, naming the pull request", () => {
    const r = resolvePlace({ tab: "queue", params: { sel: ADO } }, "unseen");
    expect(r).toMatchObject({ kind: "redirect", to: FOCUS });
    if (r.kind !== "redirect") throw new Error("expected a redirect");
    expect(r.note.title).toContain("Payments/ledger!77");
    expect(r.note.title).toMatch(/cannot open/i);
    expect(r.note.hint).toMatch(/access|connected/);
  });
});

describe("the name in the note", () => {
  it("shortens a key to repo and number, and keeps text from the address short and plain", () => {
    expect(prName(GH)).toBe("acme/api#412");
    expect(prName(ADO)).toBe("Payments/ledger!77");
    expect(prName("whatever")).toBe("that pull request");
    expect(prName("x".repeat(300))).toBe("that pull request");
  });
});

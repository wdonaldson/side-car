import { describe, expect, it, vi } from "vitest";
import { ApiError, type ApiClient } from "@prdash/shared";
import { standInPrStatus } from "./pr-status.js";

const item = (prKey: string) => ({ prKey });
const fake = (parts: {
  queue?: () => Promise<unknown>;
  historyEntry?: () => Promise<unknown>;
}) =>
  ({
    queue: vi.fn(
      parts.queue ?? (() => Promise.resolve({ items: [], total: 0 })),
    ),
    historyEntry: vi.fn(
      parts.historyEntry ??
        (() => Promise.reject(new ApiError(404, "not-in-history", "no"))),
    ),
  }) as unknown as ApiClient;

describe("the stand-in status of a pull request", () => {
  it("is open when the All open view holds it", async () => {
    const api = fake({
      queue: () =>
        Promise.resolve({
          items: [item("gh:github.com/acme/api#1")],
          total: 1,
        }),
    });
    expect(await standInPrStatus(api)("gh:github.com/acme/api#1")).toBe("open");
    expect(api.historyEntry).not.toHaveBeenCalled();
  });

  it("is closed when it is in History, and unseen when it is in neither", async () => {
    const closed = fake({ historyEntry: () => Promise.resolve({}) });
    expect(await standInPrStatus(closed)("gh:github.com/acme/api#2")).toBe(
      "closed",
    );
    expect(await standInPrStatus(fake({}))("gh:github.com/acme/api#3")).toBe(
      "unseen",
    );
  });

  it("does not guess when the list is cut short, or when a read fails", async () => {
    const cut = fake({
      queue: () => Promise.resolve({ items: [item("a")], total: 900 }),
    });
    expect(await standInPrStatus(cut)("b")).toBeNull();
    const down = fake({
      queue: () => Promise.reject(new ApiError(500, "internal", "down")),
    });
    expect(await standInPrStatus(down)("b")).toBeNull();
    const historyDown = fake({
      historyEntry: () => Promise.reject(new ApiError(500, "internal", "down")),
    });
    expect(await standInPrStatus(historyDown)("b")).toBeNull();
    const offline = fake({
      queue: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    expect(await standInPrStatus(offline)("b")).toBeNull();
  });
});

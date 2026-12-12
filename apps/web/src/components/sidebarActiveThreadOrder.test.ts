import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_SIDEBAR_ACTIVE_THREAD_ORDER,
  resolveActiveOrderedBySend,
} from "./sidebarActiveThreadOrder";

describe("resolveActiveOrderedBySend", () => {
  it("defaults to last sent message order", () => {
    expect(DEFAULT_SIDEBAR_ACTIVE_THREAD_ORDER).toBe("last_sent");
    expect(
      resolveActiveOrderedBySend({
        boringFolders: false,
        order: DEFAULT_SIDEBAR_ACTIVE_THREAD_ORDER,
      }),
    ).toBe(true);
  });

  it("keeps upstream order when set to default in the flat sidebar", () => {
    expect(resolveActiveOrderedBySend({ boringFolders: false, order: "default" })).toBe(false);
  });

  it("always sorts boring-sidebar folders by last sent message", () => {
    expect(resolveActiveOrderedBySend({ boringFolders: true, order: "default" })).toBe(true);
    expect(resolveActiveOrderedBySend({ boringFolders: true, order: "last_sent" })).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { setupMenuLabel, tourIsNew } from "./WorkspaceTopbar";

describe("workspace setup entries", () => {
  it("the account menu offers Finish setup, then Connect your apps", () => {
    expect(setupMenuLabel("finish-setup")).toBe("Finish setup");
    expect(setupMenuLabel("connect-apps")).toBe("Connect your apps");
    expect(setupMenuLabel(null)).toBeNull();
    expect(setupMenuLabel(undefined)).toBeNull();
  });
  it("the tour trigger is a plain Quick tour while the setup card shows", () => {
    expect(tourIsNew(true, "finish-setup")).toBe(false);
    expect(tourIsNew(true, "connect-apps")).toBe(true);
    expect(tourIsNew(true, null)).toBe(true);
    expect(tourIsNew(false, null)).toBe(false);
  });
});

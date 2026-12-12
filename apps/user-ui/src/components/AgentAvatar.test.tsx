import { describe, expect, it } from "vitest";
import { avatarSource } from "./AgentAvatar";
describe("avatarSource", () => {
  it("uses the coloured render when the icon carries a colour", () => {
    expect(avatarSource("pom:violet", "Anything")).toBe("design/avatars/pom-violet.png");
  });
  it("keeps today's art for plain characters and unknown icons", () => {
    expect(avatarSource("moss", "Anything")).toBe("design/avatars/moss.png");
    expect(avatarSource("pom:plaid", "Puff")).toBe("design/avatars/puff.png");
    expect(avatarSource(null, "Puff")).toBe("design/avatars/puff.png");
  });
});

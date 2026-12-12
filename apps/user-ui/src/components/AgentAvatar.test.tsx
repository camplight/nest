import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentAvatar, AgentAvatarChoices, avatarSource } from "./AgentAvatar";
describe("avatarSource", () => {
  it("uses the coloured render when the icon carries a colour", () => {
    expect(avatarSource("pom:violet", "Anything")).toBe("design/avatars/pom-violet.png");
  });
  it("uses the lime render as the base for a custom colour", () => {
    expect(avatarSource("pom:#ff4fa3", "x")).toBe("design/avatars/pom-lime.png");
  });
  it("keeps today's art for plain characters and unknown icons", () => {
    expect(avatarSource("moss", "Anything")).toBe("design/avatars/moss.png");
    expect(avatarSource("pom:plaid", "Puff")).toBe("design/avatars/puff.png");
    expect(avatarSource(null, "Puff")).toBe("design/avatars/puff.png");
  });
});
describe("AgentAvatar", () => {
  it("renders the lime render statically for a custom colour", () => {
    const html = renderToStaticMarkup(
      <AgentAvatarChoices value={{ Ada: "pom:#ff4fa3" }}><AgentAvatar name="Ada" /></AgentAvatarChoices>);
    expect(html).toMatch(/<img src="[^"]*pom-lime\.png"/);
  });
});

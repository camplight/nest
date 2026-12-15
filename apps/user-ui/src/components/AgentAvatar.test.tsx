import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentAvatar, AgentAvatarChoices, avatarSource, pickAvatarSrc } from "./AgentAvatar";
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
describe("pickAvatarSrc", () => {
  const lime = "/design/avatars/pom-lime.png";
  const want = { key: "pom:#00ff00", character: "pom", staticSrc: lime };
  it("shows lime on a first load, before anything has resolved", () => {
    expect(pickAvatarSrc(want, null)).toBe(lime);
  });
  it("shows the resolved or cached recolour for the wanted colour", () => {
    expect(pickAvatarSrc(want, { key: "pom:#00ff00", character: "pom", src: "data:new" })).toBe("data:new");
    expect(pickAvatarSrc({ ...want, cached: "data:cached" }, { key: "pom:#ff4fa3", character: "pom", src: "data:old" })).toBe("data:cached");
  });
  it("keeps the last colour of the same mascot while a new one builds", () => {
    expect(pickAvatarSrc(want, { key: "pom:#ff4fa3", character: "pom", src: "data:old" })).toBe("data:old");
  });
  it("never shows another mascot's picture", () => {
    expect(pickAvatarSrc(want, { key: "moss:#ff4fa3", character: "moss", src: "data:moss" })).toBe(lime);
  });
  it("keeps a failed recolour's plain art for its own key", () => {
    expect(pickAvatarSrc(want, { key: "pom:#00ff00", character: "pom", src: "/design/avatars/pom.png" })).toBe("/design/avatars/pom.png");
  });
});

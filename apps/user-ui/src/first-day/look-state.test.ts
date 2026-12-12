import { describe, expect, it } from "vitest";
import { initialLook, pickCharacter, pickColor, previewColor } from "./look-state";

describe("look state", () => {
  it("each mascot previews its own default until a colour is picked", () => {
    expect(previewColor(initialLook(), "moss")).toBe("sky");
    expect(previewColor(pickColor(initialLook(), "#ff4fa3"), "moss")).toBe("#ff4fa3");
  });
  it("choosing a mascot takes its default unless a colour was picked", () => {
    expect(pickCharacter(initialLook(), "pom").color).toBe("violet");
    expect(pickCharacter(pickColor(initialLook(), "sky"), "pom").color).toBe("sky");
  });
  it("stored looks count as picked", () => {
    expect(initialLook("moss", null)).toEqual({ character: "moss", color: "sky", colorPicked: false });
    expect(initialLook("moss", "coral").colorPicked).toBe(true);
    expect(initialLook()).toEqual({ character: "puff", color: "lime", colorPicked: false });
  });
});

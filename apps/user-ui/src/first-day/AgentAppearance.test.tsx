import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { initialLook } from "./look-state";
import { AgentAppearanceView, appearanceLook, saveAgentAppearance, showsAppearance } from "./AgentAppearance";

const noop = () => undefined;

describe("AgentAppearanceView", () => {
  it("offers the step-1 mascots and colours with the current look pressed", () => {
    const html = renderToStaticMarkup(<AgentAppearanceView look={initialLook("moss", "violet")} onChange={noop} />);
    expect(html).toContain("Appearance");
    expect(html.match(/aria-label="Mascot /g)).toHaveLength(5);
    for (const label of ["Leaf green", "Sky blue", "Warm coral", "Violet", "Sun yellow", "Pearl", "Custom colour"])
      expect(html).toContain(`aria-label="${label}"`);
    expect(html).toMatch(/aria-label="Mascot 2"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Mascot 2"/);
    expect(html).toMatch(/aria-label="Violet"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Violet"/);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
    // The name is never edited here.
    expect(html).not.toContain("first-day-name-hint");
    expect(html).not.toMatch(/approv/i);
  });
  it("shows the save state", () => {
    expect(renderToStaticMarkup(<AgentAppearanceView look={initialLook("moss", "violet")} onChange={noop} status="saving" />)).toContain("Saving…");
    expect(renderToStaticMarkup(<AgentAppearanceView look={initialLook("moss", "violet")} onChange={noop} status="saved" />)).toContain("Appearance saved.");
    expect(renderToStaticMarkup(<AgentAppearanceView look={initialLook("moss", "violet")} onChange={noop} error="Nope" />)).toContain("Nope");
  });
});

describe("showsAppearance", () => {
  const setup = { id: "s1", name: "Robin-Agent", character: "moss" as const, color: null, brief: "", agentId: "a1", channelId: "c1", completedAt: 1 };
  const flow = { eligible: false, offerFinish: false, step: "done" as const, apps: ["google" as const] };
  const mine = { name: "Robin-Agent", ownerHumanId: "u1" };
  it("shows only for the owner's personal agent while the flow is on", () => {
    expect(showsAppearance(mine, "u1", { setup, flow }, "Robin-Agent")).toBe(true);
    expect(showsAppearance(mine, "u1", { setup, flow: null }, "Robin-Agent")).toBe(false);
    expect(showsAppearance(mine, "u2", { setup, flow }, "Robin-Agent")).toBe(false);
    expect(showsAppearance(mine, "u1", { setup, flow }, "Other")).toBe(false);
    expect(showsAppearance(mine, "u1", { setup: { ...setup, agentId: null }, flow }, "Robin-Agent")).toBe(false);
    expect(showsAppearance(mine, "u1", null, "Robin-Agent")).toBe(false);
    expect(showsAppearance(null, "u1", { setup, flow }, "Robin-Agent")).toBe(false);
  });
});

describe("appearanceLook", () => {
  it("starts from the engine icon, then the saved setup", () => {
    expect(appearanceLook("pom:coral", { character: "moss", color: "violet" })).toEqual({ character: "pom", color: "coral", colorPicked: true });
    expect(appearanceLook("pom", { character: "moss", color: "violet" })).toEqual({ character: "pom", color: "violet", colorPicked: false });
    expect(appearanceLook(null, { character: "moss", color: null })).toEqual({ character: "moss", color: "sky", colorPicked: false });
  });
});

describe("saveAgentAppearance", () => {
  it("saves through the onboarding appearance route", async () => {
    const api = vi.fn(async () => ({ name: "Robin-Agent", character: "pom", color: "coral" }));
    await saveAgentAppearance(api, { character: "pom", color: "coral" });
    const [path, init] = api.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/onboarding/appearance");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ character: "pom", color: "coral" });
  });
});

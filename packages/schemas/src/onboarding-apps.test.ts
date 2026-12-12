import { describe, expect, it } from "vitest";
import { ONBOARDING_APPS, onboardingAppsForToolkits, toolsForAbilities, abilitiesForTools } from "./onboarding-apps";
import { agentIcon, parseAgentIcon, PersonalAgentSchema, AGENT_COLORS, AgentColorSchema, agentColorHex, MASCOT_DEFAULT_COLORS } from "./onboarding";

describe("onboarding app catalogue", () => {
  it("lists the six apps in order, with Google weighing two", () => {
    expect(ONBOARDING_APPS.map(a => a.id)).toEqual(["google","slack","trello","miro","fathom","loomio"]);
    expect(ONBOARDING_APPS.reduce((n, a) => n + a.weight, 0)).toBe(7);
    expect(ONBOARDING_APPS.find(a => a.id === "google")!.toolkits).toEqual(["gmail","googledrive"]);
  });
  it("never promises approvals in any copy", () => {
    expect(JSON.stringify(ONBOARDING_APPS)).not.toMatch(/ask(s)? you first/i);
  });
  it("keeps every ability on one of its app's toolkits with toolkit-prefixed slugs", () => {
    for (const app of ONBOARDING_APPS) for (const ability of app.abilities) {
      expect(app.toolkits).toContain(ability.toolkit);
      for (const tool of ability.tools) expect(tool.startsWith(ability.toolkit.toUpperCase() + "_")).toBe(true);
    }
  });
  it("offers the apps whose toolkits all have auth configs, in catalogue order", () => {
    expect(onboardingAppsForToolkits(["loomio", "googledrive", "gmail", "googlecalendar", "trello"])).toEqual(["google","trello","loomio"]);
    expect(onboardingAppsForToolkits(["gmail", "slack"])).toEqual(["slack"]);
    expect(onboardingAppsForToolkits([])).toEqual([]);
  });
  it("maps ticked abilities to a de-duplicated tool list per toolkit and back", () => {
    const fathom = ONBOARDING_APPS.find(a => a.id === "fathom")!;
    expect(toolsForAbilities(fathom, "fathom", ["summaries","actions"])).toEqual(["FATHOM_LIST_MEETINGS","FATHOM_GET_RECORDING_SUMMARY"]);
    const google = ONBOARDING_APPS.find(a => a.id === "google")!;
    expect(toolsForAbilities(google, "googledrive", ["read-mail","create-drive"])).toEqual(["GOOGLEDRIVE_CREATE_FILE_FROM_TEXT","GOOGLEDRIVE_CREATE_FOLDER"]);
    expect(abilitiesForTools(google, "gmail", ["GMAIL_CREATE_EMAIL_DRAFT","GMAIL_LIST_DRAFTS","GMAIL_SEND_EMAIL"])).toEqual(["draft-mail"]);
  });
});

describe("agent icon and colour", () => {
  it("round-trips character and colour through the engine icon", () => {
    expect(agentIcon("pom", "violet")).toBe("pom:violet");
    expect(agentIcon("pom", null)).toBe("pom");
    expect(parseAgentIcon("pom:violet")).toEqual({ character: "pom", color: "violet" });
    expect(parseAgentIcon("moss")).toEqual({ character: "moss", color: null });
    for (const bad of ["dragon", "pom:plaid", "", null, undefined]) expect(parseAgentIcon(bad)).toBeNull();
  });
  it("leaves the colour out when none is sent and keeps exact swatches", () => {
    // Without a colour (the legacy setup form) the agent keeps its plain mascot icon.
    expect(PersonalAgentSchema.parse({ name: "Maria-Agent" }).color).toBeUndefined();
    expect(PersonalAgentSchema.parse({ name: "Maria-Agent", color: "sky" }).color).toBe("sky");
    expect(AGENT_COLORS.map(c => `${c.id} ${c.hex} ${c.label}`)).toEqual(["lime #91d767 Leaf green","sky #59b6e8 Sky blue","coral #ff7354 Warm coral","violet #a98af5 Violet","sun #e4ef5a Sun yellow","pearl #e5ebe8 Pearl"]);
  });
});

describe("custom agent colours", () => {
  it("hex colours are normalised and bad ones rejected", () => {
    expect(parseAgentIcon("pom:#FF4FA3")).toEqual({ character: "pom", color: "#ff4fa3" });
    expect(parseAgentIcon("pom:#fff")).toBeNull();
    expect(parseAgentIcon("pom:red")).toBeNull();
    expect(parseAgentIcon("pom:#ff4fa3x")).toBeNull();
    expect(agentIcon("pom", "#ff4fa3")).toBe("pom:#ff4fa3");
    expect(AgentColorSchema.parse("#ABCDEF")).toBe("#abcdef");
    expect(agentColorHex("violet")).toBe("#a98af5");
    expect(agentColorHex("#123456")).toBe("#123456");
    expect(MASCOT_DEFAULT_COLORS).toEqual({ puff: "lime", moss: "sky", muff: "coral", pom: "violet", pip: "sun" });
  });
});

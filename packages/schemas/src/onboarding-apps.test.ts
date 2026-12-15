import { describe, expect, it } from "vitest";
import { ONBOARDING_APPS, fallbackOnboardingApp, toolsForAbilities, abilitiesForTools } from "./onboarding-apps";
import { agentIcon, parseAgentIcon, PersonalAgentSchema, AGENT_COLORS, AgentColorSchema, agentColorHex, MASCOT_DEFAULT_COLORS } from "./onboarding";

describe("onboarding app catalogue", () => {
  it("has one entry per toolkit with unique ids", () => {
    expect(ONBOARDING_APPS.map(a => a.id)).toEqual(["gmail","googledrive","googlecalendar","googlesheets","slack","trello","miro","fathom","loomio"]);
    expect(new Set(ONBOARDING_APPS.map(a => a.id)).size).toBe(ONBOARDING_APPS.length);
  });
  it("never promises approvals in any copy", () => {
    expect(JSON.stringify(ONBOARDING_APPS)).not.toMatch(/ask(s)? you first/i);
    expect(JSON.stringify(ONBOARDING_APPS)).not.toMatch(/one google sign-in/i);
  });
  it("prefixes every tool slug with its app's toolkit", () => {
    for (const app of ONBOARDING_APPS) for (const ability of app.abilities) {
      for (const tool of ability.tools) expect(tool.startsWith(app.id.toUpperCase() + "_")).toBe(true);
    }
  });
  it("splits Gmail and Drive", () => {
    const ids = (app: string) => ONBOARDING_APPS.find(a => a.id === app)!.abilities.map(a => a.id);
    expect(ids("gmail")).toEqual(["read-mail","draft-mail","send-mail"]);
    expect(ids("googledrive")).toEqual(["read-drive","create-drive"]);
  });
  it("builds a read-only fallback", () => {
    const app = fallbackOnboardingApp("notion", "Notion", ["NOTION_SEARCH"]);
    expect(app.id).toBe("notion");
    expect(app.name).toBe("Notion");
    expect(app.abilities).toEqual([{ id: "read", label: "Read Notion", chip: "reads Notion", tools: ["NOTION_SEARCH"] }]);
  });
  it("a fallback ability stays held when its tool set grows", () => {
    const grown = fallbackOnboardingApp("notion", "Notion", ["NOTION_SEARCH", "NOTION_FETCH"]);
    expect(abilitiesForTools(grown, ["NOTION_SEARCH"])).toEqual(["read"]);
    expect(abilitiesForTools(grown, ["OTHER_TOOL"])).toEqual([]);
    const gmail = ONBOARDING_APPS.find(a => a.id === "gmail")!;
    expect(abilitiesForTools(gmail, ["GMAIL_CREATE_EMAIL_DRAFT"])).toEqual([]);
  });
  it("maps ticked abilities to a de-duplicated tool list and back", () => {
    const fathom = ONBOARDING_APPS.find(a => a.id === "fathom")!;
    expect(toolsForAbilities(fathom, ["summaries","actions"])).toEqual(["FATHOM_LIST_MEETINGS","FATHOM_GET_RECORDING_SUMMARY"]);
    const drive = ONBOARDING_APPS.find(a => a.id === "googledrive")!;
    expect(toolsForAbilities(drive, ["read-mail","create-drive"])).toEqual(["GOOGLEDRIVE_CREATE_FILE_FROM_TEXT","GOOGLEDRIVE_CREATE_FOLDER"]);
    const gmail = ONBOARDING_APPS.find(a => a.id === "gmail")!;
    expect(abilitiesForTools(gmail, ["GMAIL_CREATE_EMAIL_DRAFT","GMAIL_LIST_DRAFTS","GMAIL_SEND_EMAIL"])).toEqual(["draft-mail"]);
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

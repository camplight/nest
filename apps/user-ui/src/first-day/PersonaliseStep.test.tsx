import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { agentRequestBody, greetingName, needsRestyle, PersonaliseStepView, startingLook, type PersonaliseViewProps } from "./PersonaliseStep";

const noop = () => undefined;
function render(props: Partial<PersonaliseViewProps> = {}) {
  return renderToStaticMarkup(<PersonaliseStepView greeting="Maria" name="Maria-Agent" existing={null}
    character="puff" color="lime" nameCheck={null} busy={false} error={null}
    onName={noop} onCharacter={noop} onColor={noop} onUseSuggestion={noop} onContinue={noop} onRetry={noop} {...props} />);
}

describe("PersonaliseStepView", () => {
  it("shows the suggested name, mascots and six colours", () => {
    const html = render();
    expect(html).toContain("Your agent is ready, Maria.");
    expect(html).toContain('value="Maria-Agent"');
    expect(html.match(/aria-label="Mascot /g)).toHaveLength(5);
    for (const label of ["Leaf green", "Sky blue", "Warm coral", "Violet", "Sun yellow", "Pearl"])
      expect(html).toContain(`aria-label="${label}"`);
    expect(html).toContain("Private · ready to connect");
    expect(html).toContain("Continue with Maria-Agent →");
  });
  it("explains looks are separate from access and that names are final", () => {
    const html = render();
    expect(html).toContain("not what it can access");
    expect(html).toContain("can&#x27;t rename an agent later");
    expect(html).not.toMatch(/ask(s)? you first/i);
  });
  it("shows a taken name with the suggestion", () => {
    const html = render({ nameCheck: { available: false, suggestion: "Maria-Agent-2", problem: null } });
    expect(html).toContain("try Maria-Agent-2");
    expect(html).toContain("Use Maria-Agent-2");
  });
  it("shows a creation error with retry and keeps the form", () => {
    const error = "An administrator needs to configure an enabled model and runner before you can create your agent.";
    const html = render({ error });
    expect(html).toContain(error);
    expect(html).toContain("Try again");
    expect(html).toContain('value="Maria-Agent"');
  });
  it("appearance mode keeps the name and the current look", () => {
    const existing = { name: "Robin-Agent", character: "moss" as const, color: null };
    const html = render({ existing, name: existing.name, ...startingLook(existing) });
    expect(html).toContain("Make Robin-Agent yours");
    expect(html).toContain("Pick a look for your agent. Its name stays the same.");
    expect(html).not.toContain("<input");
    expect(html).toMatch(/aria-label="Mascot 2"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Mascot 2"/);
    expect(html).toMatch(/aria-label="Leaf green"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Leaf green"/);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(html).toContain("Continue →");
    expect(html).not.toContain("Continue with");
  });
  it("a reservation without its agent shows the name read-only and still creates", () => {
    const html = render({ name: "Robin-Agent", nameFixed: true, character: "moss" });
    expect(html).toContain("Your agent is ready, Maria.");
    expect(html).toContain("Robin-Agent");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("Make Robin-Agent yours");
    expect(html).toContain("Continue with Robin-Agent →");
  });
  it("shows Setting up… while the agent is created", () => {
    expect(render({ busy: true })).toContain("Setting up…");
  });
});

describe("what Continue sends", () => {
  const bound = { name: "Robin-Agent", brief: "Plan my week", character: "moss" as const, color: "violet" as const, agentId: "a1", channelId: "c1" };
  it("creates a new agent with the typed name and the chosen look", () => {
    expect(agentRequestBody(null, " Robin-Agent ", { character: "pom", color: "sky" }))
      .toEqual({ name: "Robin-Agent", character: "pom", color: "sky", brief: "" });
  });
  it("retries a reservation with its held name and brief and the chosen look", () => {
    expect(agentRequestBody({ ...bound, agentId: null, channelId: null }, "Typed-Agent", { character: "pom", color: "sky" }))
      .toEqual({ name: "Robin-Agent", character: "pom", color: "sky", brief: "Plan my week" });
  });
  it("completes an agent whose chat is missing with its stored look, then restyles to a new one", () => {
    expect(agentRequestBody({ ...bound, channelId: null }, "", { character: "pip", color: "sun" }))
      .toEqual({ name: "Robin-Agent", character: "moss", color: "violet", brief: "Plan my week" });
    // The completed setup still has the stored look, so the new one is saved as a restyle.
    expect(needsRestyle({ character: "moss", color: "violet" }, { character: "pip", color: "sun" })).toBe(true);
    // A colourless agent sends no colour, so the bound-agent check can't refuse it.
    expect(agentRequestBody({ ...bound, color: null, channelId: null }, "", { character: "moss", color: "lime" }))
      .toEqual({ name: "Robin-Agent", character: "moss", brief: "Plan my week" });
  });
  it("only restyles a complete agent", () => {
    expect(agentRequestBody(bound, "", { character: "pip", color: "sun" })).toBeNull();
    expect(needsRestyle(bound, { character: "moss", color: "violet" })).toBe(false);
    expect(needsRestyle(bound, { character: "moss", color: "sky" })).toBe(true);
  });
  it("saves Leaf green for a colourless agent even when the member keeps the shown look", () => {
    const colourless = { character: "moss" as const, color: null };
    expect(needsRestyle(colourless, startingLook(colourless))).toBe(true);
  });
});

describe("greetingName", () => {
  it("capitalises the email's local part", () => {
    expect(greetingName("maria@camplight.net")).toBe("Maria");
    expect(greetingName("maria.ivanova@camplight.net")).toBe("Maria");
    expect(greetingName("admin")).toBe("Admin");
    expect(greetingName("")).toBe("");
  });
});

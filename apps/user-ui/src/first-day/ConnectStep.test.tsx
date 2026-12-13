import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ONBOARDING_APPS, type OnboardingApp } from "@nest/schemas";
import { AppSheetView, sheetMotion, type AppSheetViewProps } from "./AppSheet";
import { ConnectStepView, disconnectQuestion, type ConnectStepViewProps } from "./ConnectStep";
import { appStates } from "./connect-state";

const noop = () => undefined;
const apps = [...ONBOARDING_APPS];
const app = (id: string) => apps.find(candidate => candidate.id === id) as OnboardingApp;
const connectable = new Set(["gmail", "googledrive", "slack", "trello", "miro", "fathom"]);
const liveStates = appStates(apps,
  [{ id: "c1", toolkit: "gmail", status: "ACTIVE" }, { id: "c2", toolkit: "googledrive", status: "ACTIVE" }, { id: "t1", toolkit: "trello", status: "ACTIVE" }],
  [{ connectionId: "c1", tools: ["GMAIL_FETCH_EMAILS"] }, { connectionId: "c2", tools: ["GOOGLEDRIVE_FIND_FILE"] }, { connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }],
  connectable);

function renderStep(props: Partial<ConnectStepViewProps> = {}) {
  return renderToStaticMarkup(<ConnectStepView agentName="Robin-Agent" character="puff" color="lime" apps={apps} states={liveStates}
    bubble="I can't see any of your stuff yet. Plug something in?" notice={null} noticeApp={null} busy={false} justConnected={null}
    onOpen={noop} onDone={noop} onSkip={noop} onReload={noop} {...props} />);
}
function renderSheet(props: Partial<AppSheetViewProps> = {}) {
  const google = app("google");
  return renderToStaticMarkup(<AppSheetView agentName="Robin-Agent" app={google} ticked={google.abilities.map(a => a.id)}
    missingToolkits={google.toolkits} live={false} busy={false} error={null}
    onToggle={noop} onSubmit={noop} onDisconnect={noop} onClose={noop} {...props} />);
}

describe("ConnectStepView", () => {
  it("offers a way back to the agent's look only when the flow gives one", () => {
    expect(renderStep()).not.toContain("first-day-back");
    const html = renderStep({ onBack: noop });
    expect(html).toContain('class="first-day-back"');
    expect(html).toMatch(/Back<span class="first-day-visually-hidden"> to Robin-Agent(&#x27;|')s look<\/span>/);
  });
  it("shows six cards with live and unavailable states and the counter", () => {
    const html = renderStep();
    expect(html).toContain("Plug Robin-Agent into your world");
    expect(html).toContain("Every app you connect gives Robin-Agent new abilities. It works as you.");
    for (const name of ["Gmail + Drive", "Slack", "Trello", "Miro", "Fathom", "Loomio"]) expect(html).toContain(name);
    expect(html.match(/<li data-app=/g)).toHaveLength(6);
    expect(html.match(/Not available yet/g)).toHaveLength(1);
    expect(html.match(/● live/g)).toHaveLength(2);
    expect(html).toContain("3 of 7 tools plugged in");
    expect(html).toContain("creates cards");
    expect(html).toContain("Skip for now");
    expect(html).toContain("See what Robin-Agent found →");
    expect(html).not.toMatch(/ask(s)? you first/i);
  });

  it("holds the first look while abilities are saving", () => {
    expect(renderStep()).toMatch(/<button type="button" class="onboarding-primary">See what Robin-Agent found →<\/button>/);
    expect(renderStep({ busy: true })).toMatch(/<button type="button" class="onboarding-primary" disabled="">See what Robin-Agent found →<\/button>/);
  });

  it("names the missing Google sign-in on a partial card", () => {
    const states = appStates(apps, [{ id: "c1", toolkit: "gmail", status: "ACTIVE" }], [{ connectionId: "c1", tools: ["GMAIL_FETCH_EMAILS"] }], connectable);
    expect(renderStep({ states })).toContain("Drive still needs a sign-in");
  });

  it("cancelled sign-in shows a retry reason", () => {
    const html = renderStep({ notice: "Sign-in was cancelled. Try again.", noticeApp: "trello" });
    expect(html).toContain("Sign-in was cancelled. Try again.");
  });

  it("only counts the instance's enabled apps", () => {
    const html = renderStep({ apps: [app("trello"), app("slack")] });
    expect(html.match(/<li data-app=/g)).toHaveLength(2);
    expect(html).toContain("1 of 2 tools plugged in");
  });

  it("renders one wire per app with live state", () => {
    const states = appStates(apps, [{ id: "t1", toolkit: "trello", status: "ACTIVE" }], [{ connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }], connectable);
    const html = renderStep({ states });
    const svg = html.match(/<svg[^>]*class="first-day-wires"[^>]*>/)?.[0];
    expect(svg).toContain('aria-hidden="true"');
    const wires = html.match(/<path data-app="[^"]+" data-live="[^"]+"/g) ?? [];
    expect(wires).toHaveLength(6);
    expect(wires.filter(wire => wire.includes('data-live="true"'))).toEqual(['<path data-app="trello" data-live="true"']);
  });

  it("only new chips are marked for entrance", () => {
    const google = app("google");
    const toolsOn = (toolkit: string) => google.abilities.filter(ability => ability.toolkit === toolkit).flatMap(ability => ability.tools);
    const states = appStates(apps,
      [{ id: "c1", toolkit: "gmail", status: "ACTIVE" }, { id: "c2", toolkit: "googledrive", status: "ACTIVE" }, { id: "t1", toolkit: "trello", status: "ACTIVE" }],
      [{ connectionId: "c1", tools: toolsOn("gmail") }, { connectionId: "c2", tools: toolsOn("googledrive") }, { connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }],
      connectable);
    const html = renderStep({ states, justConnected: "trello" });
    const chip = (text: string) => html.match(new RegExp(`<li[^>]*>${text}</li>`))?.[0] ?? "";
    expect(chip("creates cards")).toContain("is-entering");
    expect(chip("reads email")).toMatch(/^<li/);
    expect(chip("reads email")).not.toContain("is-entering");
    expect(chip("finds docs")).not.toContain("is-entering");
    expect(renderStep()).not.toContain("is-entering");
  });
});

describe("AppSheetView", () => {
  it("sheet lists every ability ticked with no approval wording", () => {
    const html = renderSheet();
    expect(html).toContain("What Robin-Agent gets in Gmail + Drive");
    expect(html.match(/type="checkbox"/g)).toHaveLength(5);
    expect(html.match(/checked=""/g)).toHaveLength(5);
    expect(html).toContain("Send email");
    expect(html).toContain("Continue to Gmail + Drive");
    expect(html).not.toContain("Disconnect");
    expect(html).not.toMatch(/ask(s)? you first/i);
  });

  it("loomio sheet explains the API key before continuing", () => {
    const loomio = app("loomio");
    const html = renderSheet({ app: loomio, ticked: ["read"], missingToolkits: ["loomio"] });
    expect(html).toContain("Loomio doesn&#x27;t have a sign-in button for apps.");
    expect(html).toContain("loomio.com/profile/api_access");
    expect(html).toContain("Continue to Loomio");
    expect(html).not.toContain("value=");
  });

  it("a half-connected Google card signs in to Drive only for Drive abilities", () => {
    const html = renderSheet({ missingToolkits: ["googledrive"] });
    expect(html).toContain("Google&#x27;s sign-in for Drive");
    expect(html).toContain("Continue to Gmail + Drive");
    expect(renderSheet({ missingToolkits: ["googledrive"], ticked: ["read-mail"] })).toContain(">Save<");
    expect(renderSheet({ ticked: [] })).toMatch(/disabled=""[^>]*>Continue to Gmail \+ Drive/);
  });

  it("a live app saves and can disconnect", () => {
    const trello = app("trello");
    const html = renderSheet({ app: trello, ticked: ["create"], missingToolkits: [], live: true });
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toContain(">Save<");
    expect(html).toContain("Disconnect");
    expect(html).not.toContain("Continue to");
  });
  it("the sheet slides up on phones, scales in on desktop, exits faster and only fades under reduced motion", () => {
    const duration = (transition: object) => (transition as { duration: number }).duration;
    for (const [narrow, reduced] of [[false, false], [true, false], [false, true], [true, true]]) {
      const { backdrop, panel } = sheetMotion(narrow, reduced);
      expect(duration(panel.exit.transition)).toBeLessThan(duration(panel.transition));
      expect(duration(backdrop.exit.transition)).toBe(duration(panel.exit.transition));
      if (!reduced) continue;
      for (const phase of [panel.initial, panel.animate, panel.exit]) {
        expect(phase).not.toHaveProperty("y");
        expect(phase).not.toHaveProperty("scale");
      }
    }
    expect(sheetMotion(true, false).panel.initial).toEqual({ y: "100%" });
    expect(sheetMotion(false, false).panel.initial).toEqual({ opacity: 0, scale: 0.96 });
    // A leaving sheet never holds focus or blocks the page.
    expect(renderSheet({ exiting: true })).toMatch(/<div[^>]*inert=""[^>]*pointer-events:none/);
    expect(renderSheet()).not.toContain("inert");
  });
  it("disconnecting says it removes the app everywhere, not only for this agent", () => {
    expect(disconnectQuestion("Trello")).toBe("Disconnect Trello? This removes it for all your agents and projects.");
    expect(disconnectQuestion("Trello")).not.toMatch(/ask(s)? you first|approv/i);
  });
});

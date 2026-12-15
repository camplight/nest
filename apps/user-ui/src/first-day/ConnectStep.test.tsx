import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ONBOARDING_APPS, fallbackOnboardingApp, type OnboardingApp } from "@nest/schemas";
import { AppSheetView, sheetMotion, type AppSheetViewProps } from "./AppSheet";
import { ConnectStepView, disconnectQuestion, type ConnectStepViewProps } from "./ConnectStep";
import { appStates, startingTicks } from "./connect-state";

const noop = () => undefined;
const apps = [...ONBOARDING_APPS];
const app = (id: string) => apps.find(candidate => candidate.id === id) as OnboardingApp;
const connectable = new Set(apps.map(candidate => candidate.id).filter(id => id !== "loomio"));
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
  const gmail = app("gmail");
  return renderToStaticMarkup(<AppSheetView agentName="Robin-Agent" app={gmail} ticked={gmail.abilities.map(a => a.id)}
    needsSignIn live={false} busy={false} error={null}
    onToggle={noop} onSubmit={noop} onDisconnect={noop} onClose={noop} {...props} />);
}

describe("ConnectStepView", () => {
  it("offers a way back to the agent's look only when the flow gives one", () => {
    expect(renderStep()).not.toContain("first-day-back");
    const html = renderStep({ onBack: noop });
    expect(html).toContain('class="first-day-back"');
    expect(html).toMatch(/Back<span class="first-day-visually-hidden"> to Robin-Agent(&#x27;|')s look<\/span>/);
  });
  it("shows a card per app with live and unavailable states and the counter", () => {
    const html = renderStep();
    expect(html).toContain("Plug Robin-Agent into your world");
    expect(html).toContain("Every app you connect gives Robin-Agent new abilities. It works as you.");
    expect(html.match(/<li data-app=/g)).toHaveLength(apps.length);
    for (const each of apps) expect(html).toContain(`<strong>${each.name}</strong>`);
    expect(html.match(/Not available yet/g)).toHaveLength(1);
    expect(html.match(/● live/g)).toHaveLength(3);
    expect(html).toContain(`3 of ${apps.length} apps plugged in`);
    expect(html).toContain("creates cards");
    expect(html).toContain("Skip for now");
    expect(html).toContain("See what Robin-Agent found →");
    expect(html).not.toMatch(/ask(s)? you first/i);
  });

  it("holds the first look while abilities are saving", () => {
    expect(renderStep()).toMatch(/<button type="button" class="onboarding-primary">See what Robin-Agent found →<\/button>/);
    expect(renderStep({ busy: true })).toMatch(/<button type="button" class="onboarding-primary" disabled="">See what Robin-Agent found →<\/button>/);
  });

  it("shows one card per app with the apps counter", () => {
    const google = [app("gmail"), app("googledrive")];
    const html = renderStep({ apps: google, states: appStates(google, [], [], connectable) });
    expect(html).toContain("0 of 2 apps plugged in");
    const cards = html.match(/<li data-app="[^"]+"[^]*?<\/li>/g) ?? [];
    expect(cards).toHaveLength(2);
    expect(cards[0]).toContain("<strong>Gmail</strong>");
    expect(cards[1]).toContain("<strong>Google Drive</strong>");
    for (const card of cards) expect(card.match(/class="connection-app-logo/g)).toHaveLength(1);
    expect(html).not.toContain("Gmail + Drive");
  });

  it("cancelled sign-in shows a retry reason", () => {
    const html = renderStep({ notice: "Sign-in was cancelled. Try again.", noticeApp: "trello" });
    expect(html).toContain("Sign-in was cancelled. Try again.");
  });

  it("only counts the instance's enabled apps", () => {
    const html = renderStep({ apps: [app("trello"), app("slack")] });
    expect(html.match(/<li data-app=/g)).toHaveLength(2);
    expect(html).toContain("1 of 2 apps plugged in");
  });

  it("renders one wire per app with live state", () => {
    const states = appStates(apps, [{ id: "t1", toolkit: "trello", status: "ACTIVE" }], [{ connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }], connectable);
    const html = renderStep({ states });
    const svg = html.match(/<svg[^>]*class="first-day-wires"[^>]*>/)?.[0];
    expect(svg).toContain('aria-hidden="true"');
    const wires = html.match(/<path data-app="[^"]+" data-live="[^"]+"/g) ?? [];
    expect(wires).toHaveLength(apps.length);
    expect(wires.filter(wire => wire.includes('data-live="true"'))).toEqual(['<path data-app="trello" data-live="true"']);
  });

  it("only new chips are marked for entrance", () => {
    const toolsOf = (id: string) => app(id).abilities.flatMap(ability => ability.tools);
    const states = appStates(apps,
      [{ id: "c1", toolkit: "gmail", status: "ACTIVE" }, { id: "c2", toolkit: "googledrive", status: "ACTIVE" }, { id: "t1", toolkit: "trello", status: "ACTIVE" }],
      [{ connectionId: "c1", tools: toolsOf("gmail") }, { connectionId: "c2", tools: toolsOf("googledrive") }, { connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }],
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
    expect(html).toContain("What Robin-Agent gets in Gmail");
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    expect(html.match(/checked=""/g)).toHaveLength(3);
    expect(html).toContain("Send email");
    expect(html).toContain("Next, Gmail&#x27;s own sign-in window opens. Approve it and you&#x27;re straight back here.");
    expect(html).toContain("Continue to Gmail");
    expect(html).not.toContain("Disconnect");
    expect(html).not.toMatch(/ask(s)? you first/i);
  });

  it("loomio sheet explains the API key before continuing", () => {
    const loomio = app("loomio");
    const html = renderSheet({ app: loomio, ticked: ["read"] });
    expect(html).toContain("Loomio doesn&#x27;t have a sign-in button for apps.");
    expect(html).toContain("loomio.com/profile/api_access");
    expect(html).toContain("Continue to Loomio");
    expect(html).not.toContain("value=");
  });

  it("a fallback card connects with its read-only ability ticked", () => {
    const notion = fallbackOnboardingApp("notion", "Notion", ["NOTION_SEARCH", "NOTION_FETCH_PAGE"]);
    const card = renderStep({ apps: [notion], states: appStates([notion], [], [], new Set(["notion"])) });
    expect(card).toContain("<strong>Notion</strong>");
    expect(card).toContain("connection-app-logo is-generic");
    expect(card).toContain("0 of 1 apps plugged in");
    const html = renderSheet({ app: notion, ticked: startingTicks(notion, undefined) });
    expect(html.match(/type="checkbox"/g)).toHaveLength(1);
    expect(html).toMatch(/checked=""[^>]*\/><span>Read Notion<\/span>/);
    expect(html).toContain("Next, Notion&#x27;s own sign-in window opens.");
    expect(html).toMatch(/<button type="submit"[^>]*>Continue to Notion<\/button>/);
    expect(html).not.toContain("<small>");
  });

  it("a connected app saves its abilities without another sign-in", () => {
    expect(renderSheet({ needsSignIn: false })).toContain(">Save<");
    expect(renderSheet({ needsSignIn: false })).toContain("Choose what Robin-Agent can do in Gmail. It works as you.");
    expect(renderSheet({ ticked: [] })).toMatch(/disabled=""[^>]*>Continue to Gmail</);
  });

  it("a live app saves and can disconnect", () => {
    const trello = app("trello");
    const html = renderSheet({ app: trello, ticked: ["create"], needsSignIn: false, live: true });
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

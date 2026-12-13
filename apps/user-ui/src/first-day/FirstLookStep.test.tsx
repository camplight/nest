import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ONBOARDING_APPS, type OnboardingApp } from "@nest/schemas";
import { FirstLookStepView, type FirstLookStepViewProps } from "./FirstLookStep";
import type { FirstLookFinding, FirstLookReply } from "./first-look-state";

const noop = () => undefined;
const send: FirstLookStepViewProps["send"] = async () => ({ status: "sent" });
const app = (id: string) => ONBOARDING_APPS.find(candidate => candidate.id === id) as OnboardingApp;

const trelloFinding: FirstLookFinding = {
  key: "m1:0", messageId: "m1", app: "trello", title: "Three cards are due this week", description: "Two sit on the Launch board.",
  actions: { root: "__first_look_actions", elements: {
    __first_look_actions: { type: "Page", children: ["act1"] },
    act1: { type: "ActionButton", props: { label: "Show me the cards", action: { name: "show", params: {} } } },
  } },
};
const reply = (findings: FirstLookFinding[], note: string | null = null): FirstLookReply => ({ findings, note, replied: findings.length > 0 });

function renderView(props: Partial<FirstLookStepViewProps> = {}) {
  return renderToStaticMarkup(<FirstLookStepView agentName="Robin-Agent" character="puff" color="lime" channelId="c1"
    live={[app("google"), app("trello")]} reply={reply([trelloFinding])} patient={false} doneKeys={new Set()} error={null} busy={false}
    routines={null} send={send} onSent={noop} onAsk={noop} onPlan={noop} onPlugIn={noop} onBack={noop} onChat={noop} {...props} />);
}

describe("FirstLookStepView", () => {
  it("shows a placeholder per live app until its card arrives", () => {
    const html = renderView();
    expect(html).toContain("Robin-Agent already had a look around");
    expect(html).toContain("While you were plugging in…");
    expect(html).toContain("Looking through Gmail + Drive…");
    expect(html).toContain("Three cards are due this week");
    expect(html).toContain("Show me the cards");
    expect(html).not.toContain("Looking through Trello…");
    expect(html).toContain('placeholder="Or ask Robin-Agent anything…"');
    expect(html).toMatch(/<h1[^>]*tabindex="-1"[^>]*>Robin-Agent already had a look around<\/h1>/);
  });

  it("says it is still looking once patience runs out", () => {
    const html = renderView({ patient: true });
    expect(html).toContain("Still looking. I&#x27;ll post what I find in our chat.");
    expect(html).not.toContain("Looking through");
    expect(html).toContain("Three cards are due this week");
  });

  it("shows the empty state with nothing live", () => {
    const html = renderView({ live: [], reply: reply([]) });
    expect(html).toContain("Nothing plugged in yet, so nothing to look at");
    expect(html).toContain("I can still help you write, plan and think. But I&#x27;m much more useful once I can see your inbox, cards and meetings.");
    expect(html).toMatch(/<button[^>]*>Plug something in<\/button>/);
    expect(html).toMatch(/<button[^>]*>Help me plan my first week<\/button>/);
    expect(html).not.toContain("Looking through");
  });

  it("marks an acted-on card", () => {
    const html = renderView({ doneKeys: new Set([trelloFinding.key]) });
    expect(html).toContain("✓ On it");
    expect(html).toContain("Three cards are due this week");
    expect(html).not.toContain("Show me the cards");
    expect(renderView()).not.toContain("✓ On it");
  });

  it("renders the routines slot and the chat button", () => {
    const html = renderView({ routines: <p>Teach Robin-Agent a habit</p> });
    expect(html).toContain("Start chatting with Robin-Agent");
    expect(html).toContain("Teach Robin-Agent a habit");
    expect(html).toMatch(/<button[^>]*class="first-day-back"/);
  });

  it("shows the agent's note and an error with a retry", () => {
    const html = renderView({ reply: reply([trelloFinding], "Your inbox is quiet today."), error: "The look didn't start.", onRetry: noop });
    expect(html).toContain("Your inbox is quiet today.");
    expect(html).toMatch(/role="alert"[^>]*>The look didn(&#x27;|')t start\./);
    expect(html).toMatch(/<button[^>]*>Try again<\/button>/);
    expect(renderView({ error: "That didn't send." })).not.toContain("Try again");
  });

  it("lists findings for no known app after the live apps' cards", () => {
    const loose: FirstLookFinding = { key: "m1:1", messageId: "m1", app: null, title: "One more thing", description: "", actions: null };
    const html = renderView({ reply: reply([loose, trelloFinding]) });
    expect(html.indexOf("Three cards are due this week")).toBeLessThan(html.indexOf("One more thing"));
    expect(html.indexOf("Looking through Gmail + Drive…")).toBeLessThan(html.indexOf("Three cards are due this week"));
  });
});

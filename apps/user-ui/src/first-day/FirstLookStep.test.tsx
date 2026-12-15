import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ONBOARDING_APPS, type OnboardingApp } from "@nest/schemas";
import { ApiError } from "../api";
import type { EventRow } from "../types";
import { FirstLookStepView, pollLooks, requestLooks, type FirstLookStepViewProps } from "./FirstLookStep";
import { FIRST_LOOK_GIVE_UP_MS, FIRST_LOOK_PATIENCE_MS, FIRST_LOOK_POLL_MS, type AppLook, type LookRequest } from "./first-look-state";

const noop = () => undefined;
const app = (id: string) => ONBOARDING_APPS.find(candidate => candidate.id === id) as OnboardingApp;

const trelloFound: AppLook = { state: "found", finding: { app: "trello", headline: "Three cards are due this week", detail: "Two sit on the Launch board.",
  chat: { title: "Launch cards", opener: "Two Launch cards are due Friday." } } };

function renderView(props: Partial<FirstLookStepViewProps> = {}) {
  return renderToStaticMarkup(<FirstLookStepView agentName="Robin-Agent" character="puff" color="lime"
    live={[app("gmail"), app("trello")]} looks={{ gmail: { state: "pending", patient: false }, trello: trelloFound }} error={null} busy={false}
    routines={null} onAsk={noop} onPlan={noop} onPlugIn={noop} onBack={noop} onChat={noop} {...props} />);
}

describe("FirstLookStepView", () => {
  it("shows a placeholder per live app until it is done", () => {
    const html = renderView();
    expect(html).toContain("Robin-Agent already had a look around");
    expect(html).toContain("While you were plugging in…");
    expect(html).toContain("Looking through Gmail…");
    expect(html).toContain("Three cards are due this week");
    expect(html).toContain("Two sit on the Launch board.");
    expect(html).not.toContain("Looking through Trello…");
    expect(html).toContain('placeholder="Or ask Robin-Agent anything…"');
    expect(html).toMatch(/<h1[^>]*tabindex="-1"[^>]*>Robin-Agent already had a look around<\/h1>/);
  });

  it("keeps the cards to text: no buttons, no opener and no hand-over", () => {
    const html = renderView({ looks: { gmail: { state: "done" }, trello: trelloFound } });
    const cards = html.slice(html.indexOf('class="first-day-findings"'), html.indexOf('class="first-day-ask"'));
    expect(cards).not.toContain("<button");
    expect(cards).not.toContain("Two Launch cards are due Friday.");
    expect(cards).not.toContain("✓ On it");
  });

  it("says there is nothing to report for a done app without a finding", () => {
    const html = renderView({ looks: { gmail: { state: "done" }, trello: trelloFound } });
    expect(html).toContain("Nothing to report from Gmail");
    expect(html).not.toContain("Looking through");
    expect(html).not.toContain("is-placeholder");
  });

  it("claims no look for an app whose request couldn't be posted", () => {
    const html = renderView({ looks: {}, error: "Robin-Agent couldn't start looking. Try again.", onRetry: noop });
    expect(html).not.toContain("Looking through");
    expect(html).not.toContain("is-placeholder");
    expect(html).not.toContain("Nothing plugged in yet");
    expect(html).toMatch(/<button[^>]*>Try again<\/button>/);
    expect(renderView({ error: "That didn't send." })).not.toContain("Try again");
  });

  it("says it is still looking once an app's patience runs out", () => {
    const html = renderView({ looks: { gmail: { state: "pending", patient: true }, trello: { state: "pending", patient: false } } });
    expect(html).toContain("Still looking. I&#x27;ll start a chat about anything I find.");
    expect(html).not.toContain("Looking through Gmail…");
    expect(html).toContain("Looking through Trello…");
  });

  it("shows the empty state with nothing live", () => {
    const html = renderView({ live: [], looks: {} });
    expect(html).toContain("Nothing plugged in yet, so nothing to look at");
    expect(html).toContain("I can still help you write, plan and think. But I&#x27;m much more useful once I can see your inbox, cards and meetings.");
    expect(html).toMatch(/<button[^>]*>Plug something in<\/button>/);
    expect(html).toMatch(/<button[^>]*>Help me plan my first week<\/button>/);
    expect(html).not.toContain("Looking through");
  });

  it("shows no cards while loading", () => {
    const html = renderView({ loading: true });
    expect(html).not.toContain("Looking through");
    expect(html).not.toContain("Nothing plugged in yet");
  });

  it("renders the routines slot and the chat button", () => {
    const html = renderView({ routines: <p>Teach Robin-Agent a habit</p> });
    expect(html).toContain("Start chatting with Robin-Agent");
    expect(html).toContain("Teach Robin-Agent a habit");
    expect(html).toMatch(/<button[^>]*class="first-day-back"/);
  });

  it("shows the canvas being set up while finishing", () => {
    expect(renderView()).not.toContain("aria-busy=\"true\" class=\"onboarding-primary\"");
    const html = renderView({ finishing: true });
    expect(html).toMatch(/<button[^>]*class="onboarding-primary"[^>]*disabled=""[^>]*aria-busy="true"[^>]*>Setting up your canvas…<\/button>/);
    expect(html).not.toContain("Start chatting with Robin-Agent");
  });
});

describe("FirstLookStep's looks", () => {
  afterEach(() => { vi.useRealTimers(); });

  const T0 = 9_000_000;
  const now = () => Date.now();

  it("requests a look for every live app and keeps the working chat", async () => {
    const asked: string[] = [];
    const api = (async (path: string, init?: RequestInit) => {
      if (path !== "/api/onboarding/looks" || init?.method !== "POST") throw Error(`unexpected ${path}`);
      const { app: id } = JSON.parse(String(init.body)) as { app: string };
      asked.push(id);
      if (id === "gmail") throw Error("offline");
      return { channelId: "look", requestId: `rq-${id}` };
    }) as Parameters<typeof requestLooks>[0]["api"];
    const started = await requestLooks({ api, live: [app("trello"), app("gmail")], now: () => T0 });
    expect(asked).toEqual(["trello", "gmail"]);
    expect(started).toEqual({ channelId: "look", requests: { trello: { requestId: "rq-trello", seenAt: T0 } }, failed: [app("gmail")] });
  });

  it("leaves out an app the instance no longer offers (404) without a retry", async () => {
    const api = (async (_path: string, init?: RequestInit) => {
      const { app: id } = JSON.parse(String(init!.body)) as { app: string };
      if (id === "gmail") throw new ApiError("{\"error\":\"Unknown app\"}", 404);
      return { channelId: "look", requestId: `rq-${id}` };
    }) as Parameters<typeof requestLooks>[0]["api"];
    const started = await requestLooks({ api, live: [app("trello"), app("gmail")], now: () => T0 });
    expect(started).toEqual({ channelId: "look", requests: { trello: { requestId: "rq-trello", seenAt: T0 } }, failed: [] });
  });

  const human = (id: string, at: number): EventRow => ({ id, type: "message.created", source: "human:robin@example.com", createdAt: at, payload: { text: "First look" } });
  const agentMsg = (id: string, at: number, text: string): EventRow => ({ id, type: "message.created", source: "agent:Robin-Agent", createdAt: at, payload: { text } });
  const turnDone = (triggerEventId: string, at: number): EventRow =>
    ({ id: `done-${triggerEventId}`, type: "agent.turn.completed", source: "agent:Robin-Agent", createdAt: at, payload: { triggerEventId, eventCount: 1, turnStatus: "WORK_FULLY_COMPLETE" } });
  const FILLER = "Hey Robin 👋 I'm up and running. Let me check what I can see.";
  const trelloJson = JSON.stringify({ app: "trello", headline: "Three cards are due this week", detail: "Two sit on the Launch board.",
    chat: { title: "Launch cards", opener: "Two Launch cards are due Friday." } });
  const gmailJson = JSON.stringify({ app: "gmail", headline: "Nothing urgent", detail: "Your inbox is quiet.", chat: null });

  /** The working chat, which the test changes between polls; `onRead` runs after each read is answered. */
  function workingChat(onRead: (path: string) => void = noop) {
    const chat = { messages: [human("rq-trello", T0), human("rq-gmail", T0 + 10)] as EventRow[], turns: [] as EventRow[] };
    const calls: string[] = [];
    const api = (async (path: string) => {
      calls.push(path);
      if (!path.includes("channelId=look")) throw Error(`unexpected ${path}`);
      const isTurns = path.includes("typePrefix=agent.turn.");
      if (!isTurns && !path.includes("type=message.created")) throw Error(`unexpected ${path}`);
      const answer = [...(isTurns ? chat.turns : chat.messages)].reverse();
      onRead(path);
      return answer;
    }) as unknown as Parameters<typeof pollLooks>[0]["api"];
    const look = (ids: string[]) => {
      const looks: Partial<Record<string, AppLook>>[] = [];
      const requests = Object.fromEntries(ids.map(id => [id, { requestId: `rq-${id}`, seenAt: T0 + 50 } satisfies LookRequest]));
      const dispose = pollLooks({ api, channelId: "look", agentName: "Robin-Agent", requests, now, onLooks: next => looks.push(next) });
      return { looks, dispose, html: () => renderView({ live: ids.map(app), looks: looks.at(-1) ?? {} }) };
    };
    return { chat, calls, look };
  }

  it("ignores filler and shows the parsed finding", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 1_000);
    const { chat, look } = workingChat();
    chat.messages.push(agentMsg("m1", T0 + 2_000, FILLER));
    const { dispose, html } = look(["trello"]);
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    expect(html()).toContain("Looking through Trello…");
    expect(html()).not.toContain("up and running");
    // The answer comes wrapped in an envelope.
    chat.messages.push(agentMsg("m2", T0 + 5_000, JSON.stringify({ type: "message", payload: { text: "Here you go:\n" + trelloJson } })));
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    const shown = html();
    expect(shown).toContain("Three cards are due this week");
    expect(shown).toContain("Two sit on the Launch board.");
    expect(shown).not.toContain("up and running");
    expect(shown).not.toContain("Here you go");
    expect(shown).not.toContain("{");
    dispose();
  });

  it("marks an app done when its turn ends without a finding", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 1_000);
    const { chat, look } = workingChat();
    chat.messages.push(agentMsg("m1", T0 + 2_000, FILLER));
    const { dispose, html } = look(["trello"]);
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    expect(html()).toContain("Looking through Trello…");
    chat.turns.push(turnDone("rq-trello", T0 + 6_000));
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    expect(html()).toContain("Nothing to report from Trello");
    expect(html()).not.toContain("up and running");
    dispose();
  });

  it("stops polling once every live app is done", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 1_000);
    const { chat, calls, look } = workingChat();
    const { looks, dispose } = look(["trello", "gmail"]);
    chat.messages.push(agentMsg("m1", T0 + 2_000, trelloJson));
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 2);
    // Trello is in; Gmail keeps its placeholder and the reads go on.
    expect(looks.at(-1)).toMatchObject({ trello: { state: "found" }, gmail: { state: "pending" } });
    chat.messages.push(agentMsg("m2", T0 + 9_000, gmailJson));
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    expect(looks.at(-1)).toMatchObject({ trello: { state: "found" }, gmail: { state: "found" } });
    const reads = calls.length;
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(calls).toHaveLength(reads);
    dispose();
  });

  it("gives up per app after ten minutes from its request", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const { chat, calls, look } = workingChat();
    // Gmail was asked five minutes after Trello.
    chat.messages[1] = human("rq-gmail", T0 + 5 * 60_000);
    const { looks, dispose, html } = look(["trello", "gmail"]);
    await vi.advanceTimersByTimeAsync(T0 + FIRST_LOOK_PATIENCE_MS - Date.now());
    expect(looks.at(-1)).toEqual({ trello: { state: "pending", patient: true }, gmail: { state: "pending", patient: false } });
    await vi.advanceTimersByTimeAsync(T0 + FIRST_LOOK_GIVE_UP_MS - Date.now());
    expect(looks.at(-1)).toEqual({ trello: { state: "done" }, gmail: { state: "pending", patient: true } });
    expect(html()).toContain("Nothing to report from Trello");
    expect(html()).toContain("Still looking.");
    await vi.advanceTimersByTimeAsync(T0 + 5 * 60_000 + FIRST_LOOK_GIVE_UP_MS - Date.now());
    expect(looks.at(-1)).toEqual({ trello: { state: "done" }, gmail: { state: "done" } });
    const reads = calls.length;
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(calls).toHaveLength(reads);
    dispose();
  });

  it("shows a finding already in the chat when a resumed look is long past give-up", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + FIRST_LOOK_GIVE_UP_MS + 86_400_000);
    const { chat, calls, look } = workingChat();
    chat.messages.push(agentMsg("m1", T0 + 5_000, trelloJson));
    const { looks, dispose } = look(["trello", "gmail"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(looks).toEqual([{ trello: trelloFound, gmail: { state: "done" } }]);
    // One poll is one read of the turns and one of the messages; nothing more is read.
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(calls).toHaveLength(2);
    dispose();
  });

  it("reads the turns before the messages, so an answer posted just before the turn ended is not missed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 1_000);
    // The answer and the turn's end land together, right after the turns read of a poll.
    let landed = false;
    const { chat, look } = workingChat(path => {
      if (landed || !path.includes("typePrefix=agent.turn.")) return;
      landed = true;
      chat.messages.push(agentMsg("m2", T0 + 3_000, trelloJson));
      chat.turns.push(turnDone("rq-trello", T0 + 3_001));
    });
    const { looks, dispose } = look(["trello"]);
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(looks[0]).toEqual({ trello: trelloFound });
    dispose();
  });

  it("reads no messages once unmounted between the turns read and the messages read", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 1_000);
    let dispose: () => void = noop;
    const { calls, look } = workingChat(path => { if (path.includes("typePrefix=agent.turn.")) queueMicrotask(() => dispose()); });
    const looked = look(["trello"]);
    dispose = looked.dispose;
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 2);
    expect(calls.filter(path => path.includes("type=message.created"))).toEqual([]);
    expect(looked.looks).toEqual([]);
  });

  it("keeps the clock running through a failed read", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 1_000);
    const { look } = workingChat(() => { throw Error("offline"); });
    const { looks, dispose } = look(["trello"]);
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    expect(looks.at(-1)).toEqual({ trello: { state: "pending", patient: false } });
    // Without a read, the clock counts from when step 3 got the request; the next poll after that gives up.
    await vi.advanceTimersByTimeAsync(T0 + 50 + FIRST_LOOK_GIVE_UP_MS + FIRST_LOOK_POLL_MS - Date.now());
    expect(looks.at(-1)).toEqual({ trello: { state: "done" } });
    dispose();
  });
});

describe("step 3 motion", () => {
  /** Each `animation` declaration in first-day.css with its selector and the @media blocks around it. */
  function animations() {
    const css = readFileSync(new URL("./first-day.css", import.meta.url), "utf8").replace(/\/\*[^]*?\*\//g, "");
    const found: { selector: string; value: string; media: string[] }[] = [];
    const stack: string[] = [];
    let head = "";
    for (const char of css) {
      if (char === "{") { stack.push(head.trim()); head = ""; }
      else if (char === "}") { stack.pop(); head = ""; }
      else if (char === ";") {
        const match = head.trim().match(/^animation:\s*(.+)$/);
        if (match) found.push({ selector: stack.at(-1) ?? "", value: match[1]!, media: stack.filter(entry => entry.startsWith("@media")) });
        head = "";
      } else head += char;
    }
    return found;
  }

  it("runs the card cascade, the shimmer and the glow only when motion is allowed", () => {
    const step3 = animations().filter(each => /first-day-(finding|look)/.test(each.selector) && each.value !== "none");
    expect(step3.map(each => each.value.split(" ")[0])).toEqual(expect.arrayContaining(["first-day-breathe", "first-day-card-in", "first-day-shimmer"]));
    for (const each of step3) expect(each.media, each.selector).toContain("@media (prefers-reduced-motion: no-preference)");
  });
});

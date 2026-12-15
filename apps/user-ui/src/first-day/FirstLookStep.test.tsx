import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ONBOARDING_APPS, firstLookKickoff, type OnboardingApp } from "@nest/schemas";
import type { EventRow } from "../types";
import { FirstLookStepView, pollFirstLook, startFirstLook, type FirstLookStepViewProps } from "./FirstLookStep";
import { FIRST_LOOK_GIVE_UP_MS, FIRST_LOOK_POLL_MS, type FirstLookFinding, type FirstLookReply } from "./first-look-state";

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
const reply = (findings: FirstLookFinding[], note: string | null = null, over = false): FirstLookReply => ({ findings, note, over });

function renderView(props: Partial<FirstLookStepViewProps> = {}) {
  return renderToStaticMarkup(<FirstLookStepView agentName="Robin-Agent" character="puff" color="lime" channelId="c1"
    live={[app("gmail"), app("trello")]} reply={reply([trelloFinding])} looking patient={false} doneKeys={new Set()} error={null} busy={false}
    routines={null} send={send} onSent={noop} onAsk={noop} onPlan={noop} onPlugIn={noop} onBack={noop} onChat={noop} {...props} />);
}

describe("FirstLookStepView", () => {
  it("shows a placeholder per live app until its card arrives", () => {
    const html = renderView();
    expect(html).toContain("Robin-Agent already had a look around");
    expect(html).toContain("While you were plugging in…");
    expect(html).toContain("Looking through Gmail…");
    expect(html).toContain("Three cards are due this week");
    expect(html).toContain("Show me the cards");
    expect(html).not.toContain("Looking through Trello…");
    expect(html).toContain('placeholder="Or ask Robin-Agent anything…"');
    expect(html).toMatch(/<h1[^>]*tabindex="-1"[^>]*>Robin-Agent already had a look around<\/h1>/);
  });

  it("draws a card's buttons in the card itself, without the chat's block frame", () => {
    const html = renderView();
    const actions = html.slice(html.indexOf('class="first-day-finding-actions"'));
    expect(actions).toContain("Show me the cards");
    expect(actions).not.toContain("Interactive block");
    expect(actions).toContain('aria-label="Actions from Robin-Agent"');
  });

  it("claims no look while the kickoff couldn't be posted", () => {
    const html = renderView({ looking: false, reply: reply([]), error: "Robin-Agent couldn't start looking. Try again.", onRetry: noop });
    expect(html).not.toContain("Looking through");
    expect(html).not.toContain("is-placeholder");
    expect(html).not.toContain("Nothing plugged in yet");
    expect(html).toMatch(/<button[^>]*>Try again<\/button>/);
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

  it("drops the placeholders of apps the reply didn't cover once the look is over", () => {
    const html = renderView({ reply: reply([trelloFinding], null, true) });
    expect(html).toContain("Three cards are due this week");
    expect(html).not.toContain("Looking through");
    expect(html).not.toContain("Still looking");
    expect(html).not.toContain("is-placeholder");
  });

  it("shows the fallback card instead of placeholders when the reply named no app", () => {
    const fallback: FirstLookFinding = { key: "m1:fallback", messageId: "m1", app: null, title: "Here's what I found", description: "Your week looks quiet.", actions: null };
    const html = renderView({ reply: reply([fallback], null, true), patient: true });
    expect(html).toContain("Your week looks quiet.");
    expect(html).not.toContain("Looking through");
    expect(html).not.toContain("Still looking");
  });

  it("lists findings for no known app after the live apps' cards", () => {
    const loose: FirstLookFinding = { key: "m1:1", messageId: "m1", app: null, title: "One more thing", description: "", actions: null };
    const html = renderView({ reply: reply([loose, trelloFinding]) });
    expect(html.indexOf("Three cards are due this week")).toBeLessThan(html.indexOf("One more thing"));
    expect(html.indexOf("Looking through Gmail…")).toBeLessThan(html.indexOf("Three cards are due this week"));
  });
});

describe("FirstLookStep's look", () => {
  afterEach(() => { vi.useRealTimers(); });

  const kickoffAt = 1_000;
  const postedAt = 9_000_000;
  const block = JSON.stringify({ root: "f", elements: {
    f: { type: "Section", props: { app: "trello", title: "Three cards are due this week", description: "Two sit on the Launch board." }, children: ["a"] },
    a: { type: "ActionButton", props: { label: "Show me the cards", action: { name: "show", params: {} } } },
  } });
  const events: EventRow[] = [
    { id: "r1", type: "message.created", source: "agent:Robin-Agent", createdAt: kickoffAt + 5_000, payload: { text: "```json-render\n" + block + "\n```" } },
    { id: "k1", type: "message.created", source: "human:robin@example.com", createdAt: kickoffAt, payload: { text: firstLookKickoff([app("trello")]) } },
  ];

  /**
   * The API as the step sees it: Trello live (Slack too with `slack`), the kickoff and its reply already in the chat;
   * event reads take 50 ms, and a posted message lands at `postedAt`.
   */
  function fakeApi(options: { slack?: boolean } = {}) {
    const calls: { path: string; init?: RequestInit }[] = [];
    const api = (async (path: string, init?: RequestInit): Promise<unknown> => {
      calls.push({ path, init });
      if (path.startsWith("/api/integrations/toolkits")) return { items: [{ slug: "trello", connectable: true }, { slug: "slack", connectable: true }], nextCursor: null };
      if (path.startsWith("/api/integrations/connections")) return { items: [{ id: "t1", toolkit: "trello", status: "ACTIVE" },
        ...(options.slack ? [{ id: "s1", toolkit: "slack", status: "ACTIVE" }] : [])], nextCursor: null };
      if (path.includes("/grants")) return [{ connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }, ...(options.slack ? [{ connectionId: "s1", tools: ["SLACK_SEND_MESSAGE"] }] : [])];
      if (path.startsWith("/api/events")) return new Promise<unknown>(resolve => setTimeout(() => resolve(events), 50));
      if (path === "/api/messages" && init?.method === "POST") return { id: JSON.parse(String(init.body)).id, createdAt: postedAt };
      throw Error(`unexpected ${init?.method ?? "GET"} ${path}`);
    }) as unknown as Parameters<typeof startFirstLook>[0]["api"];
    const posts = () => calls.filter(call => call.init?.method === "POST").map(call => JSON.parse(String(call.init!.body)) as { id: string; text: string });
    return { api, calls, posts };
  }

  async function started(api: Parameters<typeof startFirstLook>[0]["api"], apps: OnboardingApp[], kickoff: "new" | "resume", now: number, alive?: () => boolean) {
    const promise = startFirstLook({ api, apps, agentName: "Robin-Agent", channelId: "c1", kickoff, kickoffId: "kick-2", onLive: noop, now: () => now, alive });
    await vi.advanceTimersByTimeAsync(50);
    return promise;
  }

  it("coming back from step 2 with the same apps reuses the recent kickoff, so its reply still shows", async () => {
    vi.useFakeTimers();
    const { api, posts } = fakeApi();
    expect(await started(api, [app("trello"), app("slack")], "new", kickoffAt + 60_000)).toEqual({ after: kickoffAt, elapsed: 60_000, kickoffId: "k1" });
    expect(posts()).toEqual([]);
  });

  it("asks again when the live apps changed since the kickoff, or it is past give-up", async () => {
    vi.useFakeTimers();
    const withSlack = fakeApi({ slack: true });
    expect(await started(withSlack.api, [app("trello"), app("slack")], "new", kickoffAt + 60_000)).toEqual({ after: postedAt, elapsed: 0, kickoffId: "kick-2" });
    expect(withSlack.posts()).toEqual([{ id: "kick-2", channelId: "c1", targetAgentName: "Robin-Agent", text: firstLookKickoff([app("trello"), app("slack")]) }]);
    // A reload after an app went live asks about it too, instead of waiting on a kickoff that never named it.
    const resumed = fakeApi({ slack: true });
    expect(await started(resumed.api, [app("trello"), app("slack")], "resume", kickoffAt + 60_000)).toEqual({ after: postedAt, elapsed: 0, kickoffId: "kick-2" });
    expect(resumed.posts().map(post => post.text)).toEqual([firstLookKickoff([app("trello"), app("slack")])]);
    const stale = fakeApi();
    await started(stale.api, [app("trello")], "new", kickoffAt + FIRST_LOOK_GIVE_UP_MS);
    expect(stale.posts()).toHaveLength(1);
  });

  it("posts nothing once the step has gone", async () => {
    vi.useFakeTimers();
    const { api, posts } = fakeApi({ slack: true });
    let alive = true;
    const promise = startFirstLook({ api, apps: [app("trello"), app("slack")], agentName: "Robin-Agent", channelId: "c1", kickoff: "new", kickoffId: "kick-2",
      onLive: () => { alive = false; }, now: () => kickoffAt, alive: () => alive });
    await vi.advanceTimersByTimeAsync(50);
    expect(await promise).toBeNull();
    expect(posts()).toEqual([]);
    // Gone while the app states load: not even the chat is read.
    const early = fakeApi({ slack: true });
    expect(await started(early.api, [app("trello"), app("slack")], "new", kickoffAt, () => false)).toBeNull();
    expect(early.calls.some(call => call.path.startsWith("/api/events"))).toBe(false);
  });

  it("shows the reply already in the chat when a resumed look is long past give-up", async () => {
    vi.useFakeTimers();
    const { api, calls } = fakeApi();
    let live: OnboardingApp[] = [];
    const startPromise = startFirstLook({ api, apps: [app("trello")], agentName: "Robin-Agent", channelId: "c1", kickoff: "resume", kickoffId: "kick-1",
      onLive: next => { live = next; }, now: () => kickoffAt + FIRST_LOOK_GIVE_UP_MS + 86_400_000 });
    await vi.advanceTimersByTimeAsync(50);
    const started = await startPromise;
    expect(started).toEqual({ after: kickoffAt, elapsed: FIRST_LOOK_GIVE_UP_MS + 86_400_000, kickoffId: "k1" });
    expect(live.map(each => each.id)).toEqual(["trello"]);
    expect(calls.some(call => call.init?.method === "POST")).toBe(false);

    const replies: FirstLookReply[] = [];
    let patient = false;
    const reads = () => calls.filter(call => call.path.startsWith("/api/events")).length;
    const before = reads();
    const dispose = pollFirstLook({ api, channelId: "c1", agentName: "Robin-Agent", live, started: started!,
      onReply: next => replies.push(next), onPatient: () => { patient = true; } });
    // Give-up and patience fire at once, while the first poll (turn, then replies: 50 ms each) is under way; it still lands.
    await vi.advanceTimersByTimeAsync(100);
    expect(patient).toBe(true);
    expect(replies).toHaveLength(1);
    expect(replies[0]!.findings.map(finding => finding.title)).toEqual(["Three cards are due this week"]);
    // Past give-up, nothing more is read: one poll is one read of the turn and one of the replies.
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(reads()).toBe(before + 2);
    dispose();

    const html = renderView({ live, reply: replies[0]!, patient });
    expect(html).toContain("Three cards are due this week");
    expect(html).not.toContain("Still looking");
  });

  const FILLER = "Hey manol 👋 I'm up and running. App access is switched off for now, so let me check what I can see.";
  const agentMsg = (id: string, at: number, text: string): EventRow => ({ id, type: "message.created", source: "agent:Robin-Agent", createdAt: at, payload: { text } });
  const turnDone = (triggerEventId: string, at: number): EventRow =>
    ({ id: `done-${triggerEventId}`, type: "agent.turn.completed", source: "agent:Robin-Agent", createdAt: at, payload: { triggerEventId, eventCount: 1, turnStatus: "WORK_FULLY_COMPLETE" } });

  /** A chat whose messages and turn events the test changes between polls; `onRead` runs after each read is answered. */
  function liveChat(onRead: (path: string) => void = noop) {
    const chat = { messages: [] as EventRow[], turns: [] as EventRow[] };
    const calls: string[] = [];
    const api = (async (path: string) => {
      calls.push(path);
      const isTurns = path.includes("typePrefix=agent.turn.");
      if (!isTurns && !path.includes("type=message.created")) throw Error(`unexpected ${path}`);
      const answer = [...(isTurns ? chat.turns : chat.messages)].reverse();
      onRead(path);
      return answer;
    }) as unknown as Parameters<typeof pollFirstLook>[0]["api"];
    const look = (live: OnboardingApp[]) => {
      const replies: FirstLookReply[] = [];
      let patient = false;
      const dispose = pollFirstLook({ api, channelId: "c1", agentName: "Robin-Agent", live, started: { after: kickoffAt, elapsed: 0, kickoffId: "k1" },
        onReply: next => replies.push(next), onPatient: () => { patient = true; } });
      return { replies, dispose, patient: () => patient };
    };
    return { chat, calls, look };
  }

  it("keeps looking past a filler reply until the per-app answer arrives", async () => {
    vi.useFakeTimers();
    const { chat, calls, look } = liveChat();
    chat.messages.push(agentMsg("m1", kickoffAt + 7_000, FILLER));
    const { replies, dispose } = look([app("trello")]);
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    // The filler is no card: the turn is still running.
    expect(replies.length).toBeGreaterThanOrEqual(3);
    expect(replies.every(each => !each.over && each.findings.length === 0)).toBe(true);
    chat.messages.push(agentMsg("m2", kickoffAt + 127_000, "## trello\nThree cards are due this week\nTwo sit on the Launch board."));
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    const last = replies.at(-1)!;
    expect(last.over).toBe(true);
    expect(last.findings.map(finding => [finding.app, finding.title])).toEqual([["trello", "Three cards are due this week"]]);
    expect(last.note).toBeNull();
    // The look is over: nothing more is read.
    const reads = calls.length;
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(calls).toHaveLength(reads);
    dispose();
  });

  it("shows the fallback once the turn ends without per-app sections", async () => {
    vi.useFakeTimers();
    const { chat, calls, look } = liveChat();
    chat.messages.push(agentMsg("m1", kickoffAt + 7_000, FILLER));
    const { replies, dispose } = look([app("trello"), app("gmail")]);
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 2);
    expect(replies.at(-1)).toEqual({ findings: [], note: null, over: false });
    // Another agent's turn, and this agent's turn for an older message, don't end the look.
    chat.turns.push({ ...turnDone("k1", kickoffAt + 9_000), id: "other", source: "agent:Switchyard" }, turnDone("k0", kickoffAt + 9_000));
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    expect(replies.at(-1)!.over).toBe(false);
    chat.turns.push(turnDone("k1", kickoffAt + 10_000));
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    expect(replies.at(-1)!.over).toBe(true);
    expect(replies.at(-1)!.findings.map(finding => [finding.app, finding.title])).toEqual([[null, "Here's what I found"]]);
    const reads = calls.length;
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(calls).toHaveLength(reads);
    dispose();
  });

  it("shows each app's card as it arrives and stops once every live app has one", async () => {
    vi.useFakeTimers();
    const { chat, calls, look } = liveChat();
    chat.messages.push(agentMsg("m1", kickoffAt + 5_000, "## trello\nNothing urgent\nAll quiet."));
    const { replies, dispose } = look([app("trello"), app("gmail")]);
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 2);
    // Trello's card shows; Gmail keeps its placeholder and the look goes on.
    expect(replies.at(-1)!.over).toBe(false);
    expect(replies.at(-1)!.findings.map(finding => finding.app)).toEqual(["trello"]);
    chat.messages.push(agentMsg("m2", kickoffAt + 40_000, "## gmail\nTwo emails need you\nA contract question."));
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    expect(replies.at(-1)!.over).toBe(true);
    expect(replies.at(-1)!.findings.map(finding => finding.app)).toEqual(["trello", "gmail"]);
    const reads = calls.length;
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(calls).toHaveLength(reads);
    dispose();
  });

  it("ends the look when the kickoff was absorbed into a turn already running, once the agent replied", async () => {
    vi.useFakeTimers();
    const { chat, calls, look } = liveChat();
    // The turn for an earlier kickoff (k0) was running when this one landed; the runner folds the new kickoff into it.
    chat.turns.push({ id: "start-k0", type: "agent.turn.started", source: "agent:Robin-Agent", createdAt: kickoffAt - 30_000, payload: { triggerEventId: "k0" } });
    chat.turns.push(turnDone("k0", kickoffAt + 20_000));
    const { replies, dispose, patient } = look([app("trello"), app("gmail")]);
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 2);
    // No reply since the kickoff: the kickoff may still get its own turn, so the look goes on.
    expect(replies.at(-1)).toEqual({ findings: [], note: null, over: false });
    expect(patient()).toBe(false);
    chat.messages.push(agentMsg("m1", kickoffAt + 19_000, "Your week looks quiet."));
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS);
    expect(replies.at(-1)!.over).toBe(true);
    expect(replies.at(-1)!.findings.map(finding => [finding.app, finding.description])).toEqual([[null, "Your week looks quiet."]]);
    const reads = calls.length;
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(calls).toHaveLength(reads);
    dispose();
  });

  it("reads no replies once unmounted between the turn read and the replies read", async () => {
    vi.useFakeTimers();
    let dispose: () => void = noop;
    // The step unmounts while the turn read is answered, before the poll goes on to the replies.
    const { calls, look } = liveChat(path => { if (path.includes("typePrefix=agent.turn.")) queueMicrotask(() => dispose()); });
    const looked = look([app("trello")]);
    dispose = looked.dispose;
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 2);
    expect(calls.filter(path => path.includes("type=message.created"))).toEqual([]);
    expect(looked.replies).toEqual([]);
  });

  it("reads the turn before the replies, so an answer posted just before the turn ended is not missed", async () => {
    vi.useFakeTimers();
    // The answer and the turn's end land together, right after the first read of a poll.
    let landed = false;
    const { chat, look } = liveChat(() => {
      if (landed || !chat.messages.length) return;
      landed = true;
      chat.messages.push(agentMsg("m2", kickoffAt + 127_000, "## trello\nThree cards are due this week\nTwo sit on the Launch board."));
      chat.turns.push(turnDone("k1", kickoffAt + 127_001));
    });
    chat.messages.push(agentMsg("m1", kickoffAt + 7_000, FILLER));
    const { replies, dispose } = look([app("trello")]);
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(replies.at(-1)!.findings.map(finding => [finding.app, finding.title])).toEqual([["trello", "Three cards are due this week"]]);
    dispose();
  });

  it("says the agent will post in the chat when its turn ends without a reply", async () => {
    vi.useFakeTimers();
    const { chat, calls, look } = liveChat();
    chat.turns.push({ ...turnDone("k1", kickoffAt + 10_000), type: "agent.turn.failed", payload: { triggerEventId: "k1", error: "model unavailable" } });
    const { replies, dispose, patient } = look([app("trello")]);
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 3);
    expect(replies).toEqual([{ findings: [], note: null, over: false }]);
    expect(patient()).toBe(true);
    expect(calls).toHaveLength(2);
    dispose();
  });

  it("drops a read that lands after unmount", async () => {
    vi.useFakeTimers();
    const { api } = fakeApi();
    const replies: FirstLookReply[] = [];
    const dispose = pollFirstLook({ api, channelId: "c1", agentName: "Robin-Agent", live: [app("trello")], started: { after: kickoffAt, elapsed: 0, kickoffId: "k1" },
      onReply: next => replies.push(next), onPatient: noop });
    dispose();
    await vi.advanceTimersByTimeAsync(FIRST_LOOK_POLL_MS * 2);
    expect(replies).toHaveLength(0);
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

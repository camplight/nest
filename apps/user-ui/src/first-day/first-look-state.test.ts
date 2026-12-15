import { describe, expect, it } from "vitest";
import { ONBOARDING_APPS, ONBOARDING_ROUTINES, routinePrompt, type ScheduleView } from "@nest/schemas";
import { appStates } from "./connect-state";
import type { EventRow } from "../types";
import { appLooks, FIRST_LOOK_GIVE_UP_MS, FIRST_LOOK_PATIENCE_MS, looksDone, requestLiveLooks, requestLook, routineRows } from "./first-look-state";

const apps = [...ONBOARDING_APPS];
const connectable = new Set(apps.map(app => app.id));
const routine = (id: string) => ONBOARDING_ROUTINES.find(r => r.id === id)!;
const rowOf = (rows: ReturnType<typeof routineRows>, id: string) => rows.find(r => r.routine.id === id)!;
const schedule = (channelId: string, prompt: string): ScheduleView => ({
  id: `s-${channelId}`, channelId, agent: "Robin-Agent", prompt, rule: { kind: "weekly", days: [4], time: "16:00" }, timezone: "UTC",
  on: true, pausedReason: null, nextAt: null, createdBy: "robin@example.com", createdAt: 0, updatedAt: 0, version: 1,
  source: "canvas", setBy: "robin@example.com", lastRun: null, chatTitle: "Chat", canEdit: true, canManage: true,
} as unknown as ScheduleView);

const trelloOnly = appStates(apps,
  [{ id: "t1", toolkit: "trello", status: "ACTIVE" }],
  [{ connectionId: "t1", tools: ["TRELLO_GET_MEMBERS_ME_BOARDS", "TRELLO_GET_BOARDS_LISTS_BY_ID_BOARD", "TRELLO_GET_BOARDS_CARDS_BY_ID_BOARD", "TRELLO_GET_CARDS_BY_ID_CARD"] }],
  connectable);

describe("routineRows", () => {
  it("dims a routine whose apps aren't live, naming them", () => {
    const rows = routineRows(ONBOARDING_ROUTINES, trelloOnly, [], "c1");
    expect(rowOf(rows, "morning-briefing").blocked).toBe("needs Gmail + Slack");
    expect(rowOf(rows, "friday-wrap").blocked).toBeNull();
  });

  it("names the unticked ability when the apps are live", () => {
    const states = appStates(apps,
      [{ id: "c1", toolkit: "gmail", status: "ACTIVE" }, { id: "s1", toolkit: "slack", status: "ACTIVE" }],
      [{ connectionId: "c1", tools: ["GMAIL_FETCH_EMAILS", "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", "GMAIL_FETCH_MESSAGE_BY_THREAD_ID", "GMAIL_LIST_THREADS"] },
        { connectionId: "s1", tools: ["SLACK_SEARCH_MESSAGES"] }],
      connectable);
    expect(rowOf(routineRows(ONBOARDING_ROUTINES, states, [], "c1"), "morning-briefing").blocked).toBe("needs Slack: Post as you");
  });

  it("finds a routine's schedule in this chat only, and keeps it on when blocked", () => {
    const friday = routinePrompt(routine("friday-wrap"));
    const schedules = [schedule("c2", friday), schedule("c1", friday)];
    const states = appStates(apps, [], [], connectable);
    const row = rowOf(routineRows(ONBOARDING_ROUTINES, states, schedules, "c1"), "friday-wrap");
    expect(row.schedule?.channelId).toBe("c1");
    expect(row.blocked).toBe("needs Trello");
  });
});

type Api = Parameters<typeof requestLook>[0];

/** An API that records each look request; `fail` makes the requests for those apps fail. */
function looksApi(fail: string[] = []) {
  const asked: string[] = [];
  const api = (async (path: string, init?: RequestInit) => {
    if (path !== "/api/onboarding/looks" || init?.method !== "POST") throw Error(`unexpected ${init?.method ?? "GET"} ${path}`);
    const { app } = JSON.parse(String(init.body)) as { app: string };
    asked.push(app);
    if (fail.includes(app)) throw Error("offline");
    return { channelId: `look-${app}`, requestId: `rq-${app}` };
  }) as Api;
  return { api, asked };
}

const live = (...ids: string[]) => appStates(apps,
  ids.map(id => ({ id: `conn-${id}`, toolkit: id, status: "ACTIVE" })),
  ids.map(id => ({ connectionId: `conn-${id}`, tools: [apps.find(app => app.id === id)!.abilities[0]!.tools[0]!] })),
  new Set(apps.map(app => app.id)));
const app = (id: string) => apps.find(candidate => candidate.id === id)!;

describe("requestLook", () => {
  it("posts the app to the looks route and answers the app's own working chat and request", async () => {
    const { api, asked } = looksApi();
    expect(await requestLook(api, app("trello"))).toEqual({ channelId: "look-trello", requestId: "rq-trello" });
    expect(asked).toEqual(["trello"]);
  });
});

describe("requestLiveLooks", () => {
  it("requests a look when an app goes live", async () => {
    const { api, asked } = looksApi();
    const session = new Set<string>();
    // Saved but not live yet: no look.
    await requestLiveLooks(api, "Robin-Agent", [app("trello")], live(), session);
    expect(asked).toEqual([]);
    await requestLiveLooks(api, "Robin-Agent", [app("trello")], live("trello"), session);
    expect(asked).toEqual(["trello"]);
  });

  it("requests a look for live apps without one", async () => {
    const { api, asked } = looksApi();
    const session = new Set<string>();
    await requestLiveLooks(api, "Robin-Agent", [app("trello")], live("trello"), session);
    // Step 2 opens again with Gmail and Trello live, Slack not: only Gmail is new.
    await requestLiveLooks(api, "Robin-Agent", [app("gmail"), app("trello"), app("slack")], live("gmail", "trello"), session);
    expect(asked).toEqual(["trello", "gmail"]);
    await requestLiveLooks(api, "Robin-Agent", [app("gmail"), app("trello")], live("gmail", "trello"), session);
    expect(asked).toEqual(["trello", "gmail"]);
  });

  it("swallows a failed request and asks again next time", async () => {
    const failing = looksApi(["trello"]);
    const session = new Set<string>();
    await expect(requestLiveLooks(failing.api, "Robin-Agent", [app("trello")], live("trello"), session)).resolves.toBeUndefined();
    const working = looksApi();
    await requestLiveLooks(working.api, "Robin-Agent", [app("trello")], live("trello"), session);
    expect(working.asked).toEqual(["trello"]);
  });
});

const T0 = 1_000_000;
const human = (id: string, at: number, text = "First look"): EventRow => ({ id, type: "message.created", source: "human:robin@example.com", createdAt: at, payload: { text } });
const agent = (id: string, at: number, text: string): EventRow => ({ id, type: "message.created", source: "agent:Robin-Agent", createdAt: at, payload: { text } });
const json = (value: unknown) => JSON.stringify(value);
const trelloJson = json({ app: "trello", headline: "Three cards are due this week", detail: "Two sit on the Launch board.", chat: { title: "Launch cards", opener: "Two Launch cards are due Friday." } });
const turn = (type: string, triggerEventId: string, at: number, source = "agent:Robin-Agent"): EventRow => ({ id: `${type}-${triggerEventId}-${at}`, type, source, createdAt: at, payload: { triggerEventId } });
const requests = {
  trello: { channelId: "look-trello", requestId: "rq-trello", seenAt: T0 + 50 },
  gmail: { channelId: "look-gmail", requestId: "rq-gmail", seenAt: T0 + 50 },
};

describe("appLooks", () => {
  it("shows the newest finding per app and ignores filler, other authors and unrequested apps", () => {
    const messages = [
      human("rq-trello", T0), human("rq-gmail", T0 + 10),
      agent("m1", T0 + 100, "Hey Robin 👋 let me check your boards."),
      agent("m3", T0 + 300, json({ app: "trello", headline: "Newest", detail: "", chat: null })),
      agent("m2", T0 + 200, trelloJson),
      { ...agent("x", T0 + 400, json({ app: "gmail", headline: "Not the agent", detail: "", chat: null })), source: "agent:Switchyard" },
      agent("m4", T0 + 500, json({ app: "slack", headline: "Not asked", detail: "", chat: null })),
    ];
    const looks = appLooks({ requests, messages, turns: [], agentName: "Robin-Agent", now: T0 + 1_000 });
    expect(looks).toEqual({ trello: { state: "found", finding: { app: "trello", headline: "Newest", detail: "", chat: null } }, gmail: { state: "pending", patient: false } });
    expect(looksDone(looks)).toBe(false);
  });

  it("marks an app done when its own turn ends, or a turn it was absorbed into", () => {
    const messages = [human("rq-trello", T0), human("rq-gmail", T0 + 10)];
    const own = appLooks({ requests, messages, turns: [turn("agent.turn.completed", "rq-trello", T0 + 500)], agentName: "Robin-Agent", now: T0 + 1_000 });
    expect(own).toEqual({ trello: { state: "done" }, gmail: { state: "pending", patient: false } });
    // Gmail's request landed while Trello's turn was running; that turn ending ends Gmail's look too.
    const absorbed = appLooks({ requests, messages, agentName: "Robin-Agent", now: T0 + 1_000,
      turns: [turn("agent.turn.started", "rq-trello", T0 + 5), turn("agent.turn.completed", "rq-trello", T0 + 500)] });
    expect(looksDone(absorbed)).toBe(true);
    // Another agent's turn, or a turn handed to a later continuation, ends nothing.
    const other = appLooks({ requests, messages, agentName: "Robin-Agent", now: T0 + 1_000,
      turns: [turn("agent.turn.completed", "rq-trello", T0 + 500, "agent:Switchyard"),
        { ...turn("agent.turn.completed", "rq-gmail", T0 + 500), payload: { triggerEventId: "rq-gmail", scheduledContinuation: true } }] });
    expect(looksDone(other)).toBe(false);
  });

  it("counts patience and give-up from each app's own request", () => {
    const messages = [human("rq-trello", T0), human("rq-gmail", T0 + 5 * 60_000)];
    const at = (now: number) => appLooks({ requests, messages, turns: [], agentName: "Robin-Agent", now });
    expect(at(T0 + FIRST_LOOK_PATIENCE_MS)).toEqual({ trello: { state: "pending", patient: true }, gmail: { state: "pending", patient: false } });
    expect(at(T0 + FIRST_LOOK_GIVE_UP_MS)).toEqual({ trello: { state: "done" }, gmail: { state: "pending", patient: true } });
    expect(looksDone(at(T0 + 5 * 60_000 + FIRST_LOOK_GIVE_UP_MS))).toBe(true);
  });

  it("counts from when step 3 got the request when the chat doesn't show it", () => {
    const looks = appLooks({ requests: { trello: requests.trello }, messages: [], agentName: "Robin-Agent", now: T0 + 50 + FIRST_LOOK_GIVE_UP_MS,
      turns: [turn("agent.turn.started", "rq-x", T0 - 5), turn("agent.turn.completed", "rq-x", T0 + 100)] });
    expect(looks).toEqual({ trello: { state: "done" } });
    // Without the request's time, an earlier turn ending is no sign the request was absorbed.
    expect(appLooks({ requests: { trello: requests.trello }, messages: [], agentName: "Robin-Agent", now: T0 + 100,
      turns: [turn("agent.turn.started", "rq-x", T0 - 5), turn("agent.turn.completed", "rq-x", T0 + 100)] })).toEqual({ trello: { state: "pending", patient: false } });
  });
});

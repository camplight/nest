import { describe, expect, it } from "vitest";
import { FIRST_LOOK_HEADING, ONBOARDING_APPS, ONBOARDING_ROUTINES, routinePrompt, type ScheduleView } from "@nest/schemas";
import { appStates } from "./connect-state";
import type { EventRow } from "../types";
import { parseJsonRender } from "../chat/json-render";
import { actionsOnly, firstLookFindings, firstLookTurnEnd, latestKickoff, routineRows } from "./first-look-state";

const apps = [...ONBOARDING_APPS];
/** The live apps of a look: only these need a card before the look is over. */
const liveOf = (...ids: string[]) => apps.filter(app => ids.includes(app.id));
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

const msg = (id: string, source: string, text: string, createdAt: number): EventRow => ({ id, type: "message.created", source, createdAt, payload: { text } });
const block = (spec: unknown) => "```json-render\n" + JSON.stringify(spec) + "\n```";
const finding = (app: string, title: string, description: string, buttons: string[] = []) => block({
  root: "f",
  elements: {
    f: { type: "Section", props: { app, title, description }, children: buttons.map((_, i) => `b${i}`) },
    ...Object.fromEntries(buttons.map((label, i) => [`b${i}`, { type: "ActionButton", props: { label, action: { name: "go", params: {} } } }])),
  },
});

describe("latestKickoff", () => {
  it("reuses the newest kickoff and ignores other messages", () => {
    const events = [
      msg("k1", "human:robin@example.com", `${FIRST_LOOK_HEADING}\n\nold`, 10),
      msg("k2", "human:robin@example.com", `${FIRST_LOOK_HEADING}\n\nnew`, 20),
      msg("h", "human:robin@example.com", "hello there", 30),
      msg("a", "agent:Robin-Agent", FIRST_LOOK_HEADING, 40),
    ];
    expect(latestKickoff(events)?.id).toBe("k2");
    expect(latestKickoff([events[2]!])).toBeNull();
  });
});

describe("firstLookFindings", () => {
  it("turns each json-render block into a card for its app", () => {
    const text = [finding("gmail", "Invoice due", "Pay by Friday"), finding("Trello", "Card overdue", "Ship it")].join("\n\n");
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", text, 100)], "Robin-Agent", 50, apps, false);
    expect(reply.findings.map(f => f.app)).toEqual(["gmail", "trello"]);
    expect(reply.findings.map(f => f.title)).toEqual(["Invoice due", "Card overdue"]);
    expect(reply.findings.map(f => f.description)).toEqual(["Pay by Friday", "Ship it"]);
    expect(reply.findings[0]!.key).toBe("m1:0");
    expect(reply.findings[1]!.key).toBe("m1:1");
  });

  it("keeps a block for no known app once the turn ended, without an earlier filler as the note", () => {
    const events = [
      msg("m1", "agent:Robin-Agent", "On it — give me a minute.", 100),
      msg("m2", "agent:Robin-Agent", finding("notion", "Page", "Body"), 110),
    ];
    const both = firstLookFindings(events, "Robin-Agent", 50, apps, true);
    expect(both.findings.map(f => f.app)).toEqual([null]);
    expect(both.note).toBeNull();
    expect(both.over).toBe(true);
    // A block for no known app is no per-app finding: while the turn runs, the look goes on.
    expect(firstLookFindings(events, "Robin-Agent", 50, apps, false)).toEqual({ findings: [], note: null, over: false });
  });

  it("replaces an earlier finding for the same app and truncates a long note", () => {
    const events = [
      msg("m1", "agent:Robin-Agent", finding("trello", "First", "a"), 100),
      msg("m2", "agent:Robin-Agent", finding("trello", "Second", "b") + "\n\n" + "x".repeat(300), 110),
    ];
    const reply = firstLookFindings(events, "Robin-Agent", 50, apps, false);
    expect(reply.findings.map(f => f.title)).toEqual(["Second"]);
    expect(reply.note).toBe("x".repeat(279) + "…");
  });

  it("ignores messages before the kickoff and from other authors", () => {
    const events = [
      msg("old", "agent:Robin-Agent", finding("trello", "Old", "a"), 40),
      msg("other", "agent:Someone", finding("trello", "Other", "a"), 100),
      msg("human", "human:robin@example.com", finding("trello", "Human", "a"), 100),
      { id: "nodate", type: "message.created", source: "agent:Robin-Agent", payload: { text: "hi" } } as EventRow,
    ];
    expect(firstLookFindings(events, "Robin-Agent", 50, apps, true)).toEqual({ findings: [], note: null, over: false });
  });
});

const MANOL_REPLY = [
  "Read-only first look is done — nothing was sent, posted, created, or changed anywhere. Summary of what the three apps show for the next few days:",
  "",
  "**Trello**",
  "- I have 532 open cards. Zero are due in the future; every due date is already past (mostly old meeting cadence cards).",
  '- Two recently lapsed ones look live: "Sell shares opportunity" (Governance board, due 8 Dec) and "Fix production lag" (due 4 Dec, still being worked).',
  "",
  "**Fathom (17 meetings, 30 Nov–11 Dec)**",
  "- I was invited to the 11 Dec governance meeting. Most action items are assigned to others, not me.",
  "- From the 10 Dec dev party: a teammate is to share an evals checklist with me — something to review may land soon.",
  "",
  "**Miro**",
  '- The "2026 split" board (modified 9 Dec) confirms the sale decision and lists me in the internal distribution group.',
  "",
  "**Incomplete:** Miro coverage is partial — only 30 of ~433 team boards were read.",
].join("\n");

describe("firstLookFindings plain sections", () => {
  it("turns ## sections into a finding per app", () => {
    const text = "## gmail\nTwo emails need you\nA contract question and a deck.\n\n## Google Drive\nA deck to review\nShared yesterday.\n\n## trello\nNothing urgent\nAll quiet.";
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", text, 100)], "Robin-Agent", 50, liveOf("gmail", "googledrive", "trello"), false);
    expect(reply.findings.map(f => [f.app, f.title, f.description, f.actions])).toEqual([
      ["gmail", "Two emails need you", "A contract question and a deck.", null],
      ["googledrive", "A deck to review", "Shared yesterday.", null],
      ["trello", "Nothing urgent", "All quiet.", null],
    ]);
    expect(reply.over).toBe(true);
  });

  it("reads the real reply: trello, fathom and miro, with Incomplete as no finding", () => {
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", MANOL_REPLY, 100)], "Robin-Agent", 50, apps, false);
    expect(reply.findings.map(f => f.app)).toEqual(["trello", "fathom", "miro"]);
    expect(reply.findings[0]!.title).toBe("I have 532 open cards. Zero are due in the future; every due date is already past (mostly old meeting cadence cards).");
    expect(reply.findings[1]!.title).toBe("I was invited to the 11 Dec governance meeting. Most action items are assigned to others, not me.");
    expect(reply.findings[2]!.title).toMatch(/^The "2026 split" board/);
    expect(reply.findings[2]!.description).toBe("");
    expect(reply.findings.some(f => /Incomplete|partial/.test(f.title + f.description))).toBe(false);
    expect(reply.note).toMatch(/^Read-only first look is done/);
  });

  it("caps a long description with an ellipsis", () => {
    const text = `## trello\nHeadline\n${"word ".repeat(80)}`;
    const [found] = firstLookFindings([msg("m1", "agent:Robin-Agent", text, 100)], "Robin-Agent", 50, apps, false).findings;
    expect(found!.description).toHaveLength(200);
    expect(found!.description.endsWith("…")).toBe(true);
  });

  it("shows a fallback card when the turn ended with a reply that names no app", () => {
    const text = "Your week looks quiet.\n\n- Nothing is due.\n- No meetings tomorrow.";
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", text, 100)], "Robin-Agent", 50, apps, true);
    expect(reply.over).toBe(true);
    expect(reply.note).toBeNull();
    expect(reply.findings).toEqual([{ key: "m1:fallback", messageId: "m1", app: null, title: "Here's what I found",
      description: "Your week looks quiet. Nothing is due. No meetings tomorrow.", actions: null }]);
  });

  it("still parses json-render blocks beside plain sections", () => {
    const text = [finding("gmail", "Invoice due", "Pay by Friday", ["Pay"]), "## trello\nCard overdue\nShip it"].join("\n\n");
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", text, 100)], "Robin-Agent", 50, apps, false);
    expect(reply.findings.map(f => [f.app, f.title])).toEqual([["gmail", "Invoice due"], ["trello", "Card overdue"]]);
    expect(reply.findings[0]!.actions).not.toBeNull();
  });
});

const FILLER = "Hey manol 👋 I'm up and running. App access is switched off for now, so let me check what I can see.";
const turnEvent = (type: string, triggerEventId: string, payload: Record<string, unknown> = {}, source = "agent:Robin-Agent"): EventRow =>
  ({ id: `${type}-${triggerEventId}`, type, source, createdAt: 500, payload: { triggerEventId, eventCount: 1, ...payload } });

describe("firstLookFindings while the turn runs", () => {
  it("keeps looking past a filler reply until the per-app answer arrives", () => {
    const filler = msg("m1", "agent:Robin-Agent", FILLER, 100);
    expect(firstLookFindings([filler], "Robin-Agent", 50, liveOf("trello"), false)).toEqual({ findings: [], note: null, over: false });
    const answer = msg("m2", "agent:Robin-Agent", "## trello\nThree cards are due this week\nTwo sit on the Launch board.", 220);
    const reply = firstLookFindings([answer, filler], "Robin-Agent", 50, liveOf("trello"), false);
    expect(reply.over).toBe(true);
    expect(reply.findings.map(f => [f.app, f.title, f.description])).toEqual([["trello", "Three cards are due this week", "Two sit on the Launch board."]]);
    expect(reply.findings.some(f => f.title === "Here's what I found")).toBe(false);
    expect(reply.note).toBeNull();
  });

  it("shows the fallback once the turn ends without per-app sections", () => {
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", FILLER, 100)], "Robin-Agent", 50, apps, true);
    expect(reply.over).toBe(true);
    expect(reply.findings.map(f => [f.app, f.title])).toEqual([[null, "Here's what I found"]]);
    expect(reply.findings[0]!.description).toMatch(/^Hey manol/);
  });

  it("ends the look once every live app has a card, even before the turn event", () => {
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", "## gmail\nTwo emails need you\nA contract question.", 100)], "Robin-Agent", 50, liveOf("gmail"), false);
    expect(reply.over).toBe(true);
    expect(reply.findings.map(f => f.app)).toEqual(["gmail"]);
  });

  it("shows the cards that arrived and looks on for the uncovered apps while the turn runs", () => {
    const live = liveOf("gmail", "trello");
    const gmail = msg("m1", "agent:Robin-Agent", "Starting with your inbox.\n\n## gmail\nTwo emails need you\nA contract question.", 100);
    const partial = firstLookFindings([gmail], "Robin-Agent", 50, live, false);
    expect(partial.over).toBe(false);
    expect(partial.findings.map(f => f.app)).toEqual(["gmail"]);
    expect(partial.note).toBe("Starting with your inbox.");
    // A block for no known app waits for the turn to end.
    const loose = msg("m2", "agent:Robin-Agent", finding("notion", "Page", "Body"), 110);
    expect(firstLookFindings([gmail, loose], "Robin-Agent", 50, live, false).findings.map(f => f.app)).toEqual(["gmail"]);
    const trello = msg("m3", "agent:Robin-Agent", "## trello\nNothing urgent\nAll quiet.", 120);
    const done = firstLookFindings([gmail, trello], "Robin-Agent", 50, live, false);
    expect(done.over).toBe(true);
    expect(done.findings.map(f => f.app)).toEqual(["gmail", "trello"]);
    // The turn ending also ends a partial look.
    expect(firstLookFindings([gmail], "Robin-Agent", 50, live, true).over).toBe(true);
  });

  it("builds the fallback from the newest reply, not the filler before it", () => {
    const events = [
      msg("m1", "agent:Robin-Agent", FILLER, 100),
      msg("m2", "agent:Robin-Agent", "Your week looks quiet.\n\n- Nothing is due.", 220),
    ];
    const reply = firstLookFindings(events, "Robin-Agent", 50, apps, true);
    expect(reply.findings.map(f => [f.key, f.title, f.description])).toEqual([["m2:fallback", "Here's what I found", "Your week looks quiet. Nothing is due."]]);
  });
});

describe("firstLookTurnEnd", () => {
  const at = (event: EventRow, createdAt: number): EventRow => ({ ...event, id: `${event.id}-${createdAt}`, createdAt });

  it("names the kickoff's own turn once it completed or failed", () => {
    expect(firstLookTurnEnd([turnEvent("agent.turn.completed", "k1", { turnStatus: "WORK_FULLY_COMPLETE" })], "Robin-Agent", "k1", 50)).toBe("kickoff");
    expect(firstLookTurnEnd([turnEvent("agent.turn.completed", "k1", { cancelled: true })], "Robin-Agent", "k1", 50)).toBe("kickoff");
    expect(firstLookTurnEnd([turnEvent("agent.turn.failed", "k1", { error: "model unavailable" })], "Robin-Agent", "k1", 50)).toBe("kickoff");
  });

  it("ignores other turns, other agents, a turn still running and one handed to a later continuation", () => {
    expect(firstLookTurnEnd([turnEvent("agent.turn.started", "k1")], "Robin-Agent", "k1", 50)).toBeNull();
    expect(firstLookTurnEnd([turnEvent("agent.turn.completed", "k0")], "Robin-Agent", "k1", 50)).toBeNull();
    expect(firstLookTurnEnd([turnEvent("agent.turn.completed", "k1", {}, "agent:Switchyard")], "Robin-Agent", "k1", 50)).toBeNull();
    expect(firstLookTurnEnd([turnEvent("agent.turn.completed", "k1", { scheduledContinuation: true, turnStatus: "RETRY_LATER" })], "Robin-Agent", "k1", 50)).toBeNull();
    expect(firstLookTurnEnd([turnEvent("agent.turn.completed", "k1")], "Robin-Agent", null, 50)).toBeNull();
  });

  it("names a turn the kickoff was absorbed into: running when the kickoff landed, ended after it", () => {
    // The kickoff landed at 500, while the turn for an earlier message (k0, started at 400) was running.
    const started = at(turnEvent("agent.turn.started", "k0"), 400);
    expect(firstLookTurnEnd([at(turnEvent("agent.turn.completed", "k0"), 600), started], "Robin-Agent", "k1", 500)).toBe("absorbed");
    expect(firstLookTurnEnd([at(turnEvent("agent.turn.failed", "k0", { error: "boom" }), 600), started], "Robin-Agent", "k1", 500)).toBe("absorbed");
    // Still running, ended before the kickoff, started after it, or another agent's: none of these.
    expect(firstLookTurnEnd([started], "Robin-Agent", "k1", 500)).toBeNull();
    expect(firstLookTurnEnd([at(turnEvent("agent.turn.completed", "k0"), 450), started], "Robin-Agent", "k1", 500)).toBeNull();
    expect(firstLookTurnEnd([at(turnEvent("agent.turn.completed", "k2"), 600), at(turnEvent("agent.turn.started", "k2"), 550)], "Robin-Agent", "k1", 500)).toBeNull();
    expect(firstLookTurnEnd([at(turnEvent("agent.turn.completed", "k0", {}, "agent:Switchyard"), 600), at(turnEvent("agent.turn.started", "k0", {}, "agent:Switchyard"), 400)], "Robin-Agent", "k1", 500)).toBeNull();
  });
});

describe("actionsOnly", () => {
  const specOf = (text: string) => {
    const parsed = parseJsonRender(text.replace(/^```json-render\n|\n```$/g, ""));
    if (!("spec" in parsed)) throw new Error("bad spec");
    return parsed.spec;
  };

  it("keeps only the action buttons for the card body", () => {
    const spec = specOf(block({
      root: "q",
      elements: {
        q: { type: "Question", props: { label: "Which?" }, children: ["b0", "b1"] },
        b0: { type: "ActionButton", props: { label: "One" } },
        b1: { type: "ActionButton", props: { label: "Two" } },
      },
    }));
    const only = actionsOnly(spec)!;
    expect(only.root).toBe("__first_look_actions");
    expect(only.elements.__first_look_actions).toEqual({ type: "Page", children: ["b0", "b1"] });
    expect(Object.keys(only.elements).sort()).toEqual(["__first_look_actions", "b0", "b1"]);
  });

  it("gives null for a block without buttons", () => {
    expect(actionsOnly(specOf(block({ root: "s", elements: { s: { type: "Section", props: { title: "T" } } } })))).toBeNull();
  });
});

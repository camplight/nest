import { describe, expect, it } from "vitest";
import { FIRST_LOOK_HEADING, ONBOARDING_APPS, ONBOARDING_ROUTINES, routinePrompt, type ScheduleView } from "@nest/schemas";
import { appStates } from "./connect-state";
import type { EventRow } from "../types";
import { parseJsonRender } from "../chat/json-render";
import { actionsOnly, firstLookFindings, latestKickoff, routineRows } from "./first-look-state";

const apps = [...ONBOARDING_APPS];
const connectable = new Set(["gmail", "googledrive", "slack", "trello", "miro", "fathom", "loomio"]);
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
    expect(rowOf(rows, "morning-briefing").blocked).toBe("needs Gmail + Drive + Slack");
    expect(rowOf(rows, "friday-wrap").blocked).toBeNull();
  });

  it("names the unticked ability when the apps are live", () => {
    const states = appStates(apps,
      [{ id: "c1", toolkit: "gmail", status: "ACTIVE" }, { id: "c2", toolkit: "googledrive", status: "ACTIVE" }, { id: "s1", toolkit: "slack", status: "ACTIVE" }],
      [{ connectionId: "c1", tools: ["GMAIL_FETCH_EMAILS", "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", "GMAIL_FETCH_MESSAGE_BY_THREAD_ID", "GMAIL_LIST_THREADS"] },
        { connectionId: "c2", tools: ["GOOGLEDRIVE_FIND_FILE"] },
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
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", text, 100)], "Robin-Agent", 50, apps);
    expect(reply.findings.map(f => f.app)).toEqual(["google", "trello"]);
    expect(reply.findings.map(f => f.title)).toEqual(["Invoice due", "Card overdue"]);
    expect(reply.findings.map(f => f.description)).toEqual(["Pay by Friday", "Ship it"]);
    expect(reply.findings[0]!.key).toBe("m1:0");
    expect(reply.findings[1]!.key).toBe("m1:1");
  });

  it("keeps unmatched blocks and plain text", () => {
    const events = [
      msg("m1", "agent:Robin-Agent", "On it — give me a minute.", 100),
      msg("m2", "agent:Robin-Agent", finding("notion", "Page", "Body"), 110),
    ];
    const both = firstLookFindings(events, "Robin-Agent", 50, apps);
    expect(both.findings.map(f => f.app)).toEqual([null]);
    expect(both.note).toBe("On it — give me a minute.");
  });

  it("replaces an earlier finding for the same app and truncates a long note", () => {
    const events = [
      msg("m1", "agent:Robin-Agent", finding("trello", "First", "a"), 100),
      msg("m2", "agent:Robin-Agent", finding("trello", "Second", "b") + "\n\n" + "x".repeat(300), 110),
    ];
    const reply = firstLookFindings(events, "Robin-Agent", 50, apps);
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
    expect(firstLookFindings(events, "Robin-Agent", 50, apps)).toEqual({ findings: [], note: null, replied: false });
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
    const text = "## google\nTwo emails need you\nA contract question and a deck.\n\n## trello\nNothing urgent\nAll quiet.";
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", text, 100)], "Robin-Agent", 50, apps);
    expect(reply.findings.map(f => [f.app, f.title, f.description, f.actions])).toEqual([
      ["google", "Two emails need you", "A contract question and a deck.", null],
      ["trello", "Nothing urgent", "All quiet.", null],
    ]);
    expect(reply.replied).toBe(true);
  });

  it("reads the real reply: trello, fathom and miro, with Incomplete as no finding", () => {
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", MANOL_REPLY, 100)], "Robin-Agent", 50, apps);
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
    const [found] = firstLookFindings([msg("m1", "agent:Robin-Agent", text, 100)], "Robin-Agent", 50, apps).findings;
    expect(found!.description).toHaveLength(200);
    expect(found!.description.endsWith("…")).toBe(true);
  });

  it("shows a fallback card when a reply names no app", () => {
    const text = "Your week looks quiet.\n\n- Nothing is due.\n- No meetings tomorrow.";
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", text, 100)], "Robin-Agent", 50, apps);
    expect(reply.replied).toBe(true);
    expect(reply.note).toBeNull();
    expect(reply.findings).toEqual([{ key: "m1:fallback", messageId: "m1", app: null, title: "Here's what I found",
      description: "Your week looks quiet. Nothing is due. No meetings tomorrow.", actions: null }]);
  });

  it("still parses json-render blocks beside plain sections", () => {
    const text = [finding("gmail", "Invoice due", "Pay by Friday", ["Pay"]), "## trello\nCard overdue\nShip it"].join("\n\n");
    const reply = firstLookFindings([msg("m1", "agent:Robin-Agent", text, 100)], "Robin-Agent", 50, apps);
    expect(reply.findings.map(f => [f.app, f.title])).toEqual([["google", "Invoice due"], ["trello", "Card overdue"]]);
    expect(reply.findings[0]!.actions).not.toBeNull();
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

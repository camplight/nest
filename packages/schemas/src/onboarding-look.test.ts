import { describe, expect, it } from "vitest";
import { ONBOARDING_APPS } from "./onboarding-apps";
import { firstLookRequest, lookTurnEnded, parseLookFindings, type LookEvent } from "./onboarding-look";
import { memberFirstName, starterCanvasName } from "./onboarding";

const trello = ONBOARDING_APPS.find((a) => a.id === "trello")!;
const ids = ["trello", "gmail"];
const obj = (o: Record<string, unknown>) => JSON.stringify(o);
const finding = (app: string, headline = "Two cards due", chat: unknown = null) =>
  obj({ app, headline, detail: "Details", chat });

describe("firstLookRequest", () => {
  it("builds a one-app request", () => {
    const text = firstLookRequest(trello);
    expect(text).toContain("trello");
    expect(text).toContain("Trello");
    expect(text).toContain('"chat":{"title"');
    expect(text).toContain("read tools only");
    expect(text).toContain("one or two read calls");
    expect(text).toContain("Reply with only this JSON object, no greeting or other message");
    expect(text).toContain("opener");
  });

  it("says plainly that the look changes nothing", () => {
    expect(firstLookRequest(trello)).toContain("Do not send, post, create, move or change anything.");
  });

  it("names the way in: a runnable command with the connection id, its granted tools and a two-call cap", () => {
    const access = { connectionId: "conn-123", tools: ["TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER", "TRELLO_ADD_CARDS"] };
    const text = firstLookRequest(trello, access);
    // Run by full path with node, as the skill says, never from inside its directory.
    expect(text).toContain("`node SKILL_DIR/scripts/connections.mjs execute conn-123 TOOL < args.json`");
    expect(text).toContain("SKILL_DIR is the nest-connections skill's directory");
    expect(text).toContain("do not `cd` into it");
    // Not known to be read-only: every granted tool, and the agent picks the read ones.
    expect(text).toContain("Granted Trello tools: TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER, TRELLO_ADD_CARDS. Pick read actions only.");
    expect(text).toMatch(/Skip `list`, `schema` and any other .*skill unless an `execute` call fails on its arguments/);
    expect(text).toContain("Stop after two calls, then answer.");
    expect(text).toContain("Do not send, post, create, move or change anything.");
    // The rest of the request is the same as without access.
    for (const line of firstLookRequest(trello).split("\n").slice(1)) expect(text).toContain(line);
  });

  it("lists only the granted read tools when they are known", () => {
    const text = firstLookRequest(trello, { connectionId: "conn-123", tools: ["TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER"], readOnly: true });
    expect(text).toContain("Granted Trello read tools: TRELLO_GET_MEMBERS_BOARDS_BY_ID_MEMBER.");
    expect(text).not.toContain("Pick read actions only.");
    expect(text).toContain("Do not send, post, create, move or change anything.");
  });

  it("falls back to the plain request without a connection or without granted tools", () => {
    const plain = firstLookRequest(trello);
    expect(plain).not.toContain("nest-connections");
    expect(plain).not.toContain("execute");
    expect(firstLookRequest(trello, null)).toBe(plain);
    expect(firstLookRequest(trello, { connectionId: "conn-123", tools: [] })).toBe(plain);
  });

  it("keeps a long grant compact", () => {
    const tools = Array.from({ length: 40 }, (_, i) => `TRELLO_TOOL_${i}`);
    const text = firstLookRequest(trello, { connectionId: "conn-123", tools });
    expect(text).toContain("TRELLO_TOOL_0");
    expect(text).not.toContain("TRELLO_TOOL_39");
    expect(text).toContain("and 15 more");
  });
});

describe("parseLookFindings", () => {
  it("reads a bare object", () => {
    expect(parseLookFindings([finding("trello")], ids).trello).toEqual({
      app: "trello", headline: "Two cards due", detail: "Details", chat: null,
    });
  });

  it("reads an object in a code fence and in prose", () => {
    const fenced = `Here:\n\`\`\`json\n${finding("trello")}\n\`\`\``;
    const prose = `Sure, {not json} and then ${finding("gmail", "Inbox quiet")} done.`;
    const found = parseLookFindings([fenced, prose], ids);
    expect(found.trello.headline).toBe("Two cards due");
    expect(found.gmail.headline).toBe("Inbox quiet");
  });

  it("reads an object nested in an event envelope", () => {
    const inner = finding("trello", "Board is calm");
    const text = `I have a quick glance. ${obj({
      turnStatus: "WORK_FULLY_COMPLETE",
      type: "message.created",
      payload: { text: inner },
    })}`;
    expect(parseLookFindings([text], ids).trello.headline).toBe("Board is calm");
  });

  it("prefers an app's top-level object over one quoted in an envelope in the same text", () => {
    const quoted = obj({ type: "message.created", payload: { text: finding("trello", "Quoted", { title: "Quoted", opener: "Quoted opener" }) } });
    const own = finding("trello", "Own", { title: "Own chat", opener: "Own opener" });
    expect(parseLookFindings([`${own} ${quoted}`], ids).trello.chat).toEqual({ title: "Own chat", opener: "Own opener" });
    expect(parseLookFindings([`${quoted} ${own}`], ids).trello.headline).toBe("Own");
    // Another app's envelope in the same text still counts.
    const gmail = obj({ payload: { text: finding("gmail", "Inbox quiet") } });
    expect(parseLookFindings([`${own} ${gmail}`], ids).gmail.headline).toBe("Inbox quiet");
  });

  it("newest object per app wins", () => {
    const found = parseLookFindings([finding("trello", "Old"), finding("trello", "New")], ids);
    expect(found.trello.headline).toBe("New");
  });

  it("drops unknown apps and empty headlines", () => {
    expect(parseLookFindings([finding("slack"), finding("trello", "   "), obj({ headline: "x" })], ids)).toEqual({});
  });

  it("caps long fields, marking the cut", () => {
    const chat = { title: "t".repeat(100), opener: "o".repeat(900) };
    const o = obj({ app: "trello", headline: "h".repeat(500), detail: "d".repeat(500), chat });
    const f = parseLookFindings([o], ids).trello;
    expect(f.headline).toHaveLength(120);
    expect(f.detail).toHaveLength(300);
    expect(f.chat?.title).toHaveLength(60);
    expect(f.chat?.opener).toHaveLength(600);
    for (const value of [f.headline, f.detail, f.chat!.title, f.chat!.opener]) expect(value.endsWith("…")).toBe(true);
  });

  it("cuts an over-long string on a word boundary", () => {
    const words = "Launch card due Friday ".repeat(10).trim();
    const f = parseLookFindings([obj({ app: "trello", headline: "x", detail: "d", chat: { title: words, opener: "Look." } })], ids).trello;
    expect(f.chat!.title.length).toBeLessThanOrEqual(60);
    expect(f.chat!.title).toBe("Launch card due Friday Launch card due Friday Launch card…");
  });

  it("never splits a surrogate pair when cutting", () => {
    const title = `${"a".repeat(58)}😀😀`;
    const f = parseLookFindings([obj({ app: "trello", headline: "x", detail: "d", chat: { title, opener: "Look." } })], ids).trello;
    expect(f.chat!.title).toBe(`${"a".repeat(58)}…`);
    expect(f.chat!.title.length).toBeLessThanOrEqual(60);
  });

  it("collapses whitespace and strips control and bidi characters", () => {
    const f = parseLookFindings([obj({
      app: "trello",
      headline: "  Two\ncards\t\tdue \u0007now\u202e  ",
      detail: "Line one\r\n\r\nLine\u2066 two\u2069",
      chat: { title: "Launch\u200f card\u0000", opener: "Draft\n   an update?" },
    })], ids).trello;
    expect(f).toEqual({
      app: "trello", headline: "Two cards due now", detail: "Line one Line two",
      chat: { title: "Launch card", opener: "Draft an update?" },
    });
  });

  it("chat null stays null", () => {
    expect(parseLookFindings([finding("trello", "Nothing urgent", null)], ids).trello.chat).toBeNull();
  });
});

describe("lookTurnEnded", () => {
  const agent = "Robin-Agent";
  const ev = (type: string, payload: unknown, createdAt?: number, source = `agent:${agent}`): LookEvent => ({
    type, source, createdAt, payload,
  });

  it("a turn naming the request ends the look", () => {
    const events = [ev("agent.turn.completed", { triggerEventId: "req" }, 20)];
    expect(lookTurnEnded(events, agent, "req", 10)).toBe(true);
    expect(lookTurnEnded([ev("agent.turn.failed", { triggerEventId: "req" }, 20)], agent, "req", 10)).toBe(true);
    expect(lookTurnEnded(events, agent, "other", 10)).toBe(false);
    expect(lookTurnEnded([ev("agent.turn.completed", { triggerEventId: "req" }, 20, "agent:Someone")], agent, "req", 10)).toBe(false);
  });

  it("a request absorbed into a running turn ends when that turn ends", () => {
    const events = [
      ev("agent.turn.started", { triggerEventId: "earlier" }, 5),
      ev("agent.turn.completed", { triggerEventId: "earlier" }, 30),
    ];
    expect(lookTurnEnded(events, agent, "req", 10)).toBe(true);
    expect(lookTurnEnded(events.slice(0, 1), agent, "req", 10)).toBe(false);
    expect(lookTurnEnded([events[0], ev("agent.turn.completed", { triggerEventId: "earlier" }, 8)], agent, "req", 10)).toBe(false);
  });

  it("a scheduled continuation does not end the look", () => {
    const events = [ev("agent.turn.completed", { triggerEventId: "req", scheduledContinuation: true }, 20)];
    expect(lookTurnEnded(events, agent, "req", 10)).toBe(false);
  });
});

describe("memberFirstName", () => {
  it("is the capitalised first word of the username, or empty", () => {
    expect(memberFirstName("robin@example.com")).toBe("Robin");
    expect(memberFirstName("kai.lee@example.com")).toBe("Kai");
    expect(memberFirstName("@example.com")).toBe("");
    expect(starterCanvasName("robin@example.com")).toBe("Robin's canvas");
    expect(starterCanvasName("")).toBe("My canvas");
  });
});

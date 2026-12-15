import { describe, expect, it } from "vitest";
import { ONBOARDING_APPS } from "./onboarding-apps";
import { firstLookRequest, lookTurnEnded, parseLookFindings, type LookEvent } from "./onboarding-look";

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

  it("newest object per app wins", () => {
    const found = parseLookFindings([finding("trello", "Old"), finding("trello", "New")], ids);
    expect(found.trello.headline).toBe("New");
  });

  it("drops unknown apps and empty headlines", () => {
    expect(parseLookFindings([finding("slack"), finding("trello", "   "), obj({ headline: "x" })], ids)).toEqual({});
  });

  it("caps long fields", () => {
    const chat = { title: "t".repeat(100), opener: "o".repeat(900) };
    const o = obj({ app: "trello", headline: "h".repeat(500), detail: "d".repeat(500), chat });
    const f = parseLookFindings([o], ids).trello;
    expect(f.headline).toHaveLength(120);
    expect(f.detail).toHaveLength(300);
    expect(f.chat?.title).toHaveLength(60);
    expect(f.chat?.opener).toHaveLength(600);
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

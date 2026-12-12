import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ONBOARDING_APPS } from "@nest/schemas";
import { abilityChips, appStates, grantTools, liveWeight, readProviderReturn, rememberPending } from "./connect-state";

const all = new Set(["gmail", "googledrive", "slack", "trello", "miro", "fathom", "loomio"]);
const active = (id: string, toolkit: string) => ({ id, toolkit, status: "ACTIVE" });

describe("appStates", () => {
  it("google is partial until both toolkits are connected and granted", () => {
    const partial = appStates([...ONBOARDING_APPS], [active("c1", "gmail")], [{ connectionId: "c1", tools: ["GMAIL_FETCH_EMAILS"] }], all);
    expect(partial.google.state).toBe("partial");
    expect(partial.google.missingToolkits).toEqual(["googledrive"]);
    expect(partial.google.connections).toEqual({ gmail: "c1" });
    expect(liveWeight(partial)).toBe(0);

    const live = appStates([...ONBOARDING_APPS], [active("c1", "gmail"), active("c2", "googledrive")],
      [{ connectionId: "c1", tools: ["GMAIL_FETCH_EMAILS"] }, { connectionId: "c2", tools: ["GOOGLEDRIVE_FIND_FILE"] }], all);
    expect(live.google.state).toBe("live");
    expect(live.google.missingToolkits).toEqual([]);
    expect(liveWeight(live)).toBe(2);
  });

  it("an active connection without grants is connected-ungranted, not live", () => {
    const states = appStates([...ONBOARDING_APPS], [active("t1", "trello")], [], all);
    expect(states.trello.state).toBe("connected-ungranted");
    expect(appStates([...ONBOARDING_APPS], [active("t1", "trello")], [{ connectionId: "t1", tools: [] }], all).trello.state).toBe("connected-ungranted");
    expect(appStates([...ONBOARDING_APPS], [{ id: "t1", toolkit: "trello", status: "INITIATED" }], [], all).trello.state).toBe("available");
    expect(liveWeight(states)).toBe(0);
  });

  it("apps without a connectable toolkit are unavailable", () => {
    const connectable = new Set([...all].filter(slug => slug !== "loomio"));
    const states = appStates([...ONBOARDING_APPS], [], [], connectable);
    expect(states.loomio.state).toBe("unavailable");
    expect(states.slack.state).toBe("available");
    const noDrive = appStates([...ONBOARDING_APPS], [], [], new Set(["gmail"]));
    expect(noDrive.google.state).toBe("unavailable");
  });

  it("chips follow catalogue order and only granted abilities", () => {
    const states = appStates([...ONBOARDING_APPS], [active("t1", "trello")], [{ connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }], all);
    expect(abilityChips(states)).toEqual(["creates cards"]);
    const two = appStates([...ONBOARDING_APPS], [active("t1", "trello"), active("c1", "gmail")],
      [{ connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }, { connectionId: "c1", tools: ["GMAIL_SEND_EMAIL", "GMAIL_REPLY_TO_THREAD", "GMAIL_SEND_DRAFT"] }], all);
    expect(abilityChips(two)).toEqual(["sends email", "creates cards"]);
  });
});

describe("grantTools", () => {
  it("replaces the app's ability tools and keeps tools granted elsewhere", () => {
    const trello = ONBOARDING_APPS.find(app => app.id === "trello")!;
    expect(grantTools(trello, "trello", ["create"], ["TRELLO_GET_MEMBERS_ME_BOARDS", "TRELLO_DELETE_CARD"]))
      .toEqual(["TRELLO_DELETE_CARD", "TRELLO_ADD_CARDS"]);
    expect(grantTools(trello, "trello", [], [])).toEqual([]);
  });
});

describe("provider return", () => {
  let stored: Map<string, string>;
  beforeEach(() => {
    stored = new Map();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("provider return reads the pending note once and treats anything but success as cancelled", () => {
    rememberPending("u1", "trello", "trello", ["boards"]);
    expect(stored.has("nest:first-day-pending")).toBe(true);
    const url = new URL("https://nest.test/?status=failed&connected_account_id=x");
    expect(readProviderReturn("u1", url)).toEqual({ app: "trello", toolkit: "trello", abilityIds: ["boards"], outcome: "cancelled" });
    expect(readProviderReturn("u1", url)).toBeNull();

    rememberPending("u1", "trello", "trello", ["boards"]);
    expect(readProviderReturn("u2", url)).toBeNull();
    expect(readProviderReturn("u1", new URL("https://nest.test/?status=success&connected_account_id=x")))
      .toEqual({ app: "trello", toolkit: "trello", abilityIds: ["boards"], outcome: "success" });
  });

  it("ignores a note for a toolkit the app doesn't use", () => {
    stored.set("nest:first-day-pending", JSON.stringify({ owner: "u1", app: "trello", toolkit: "gmail", abilityIds: [] }));
    expect(readProviderReturn("u1", new URL("https://nest.test/?status=success"))).toBeNull();
    expect(stored.has("nest:first-day-pending")).toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ONBOARDING_APPS, fallbackOnboardingApp, type OnboardingApp } from "@nest/schemas";
import { appChips, appStates, grantedAbilities, grantTools, liveCount, readProviderReturn, rememberPending, startingTicks } from "./connect-state";

const apps = [...ONBOARDING_APPS];
const app = (id: string) => apps.find(candidate => candidate.id === id) as OnboardingApp;
const all = new Set(apps.map(candidate => candidate.id));
const active = (id: string, toolkit: string) => ({ id, toolkit, status: "ACTIVE" });
const toolsOf = (id: string) => app(id).abilities.flatMap(ability => ability.tools);

describe("appStates", () => {
  it("a toolkit granted before the split shows live with its abilities", () => {
    // The old combined card saved Gmail's and Drive's grants on each toolkit's own connection.
    const states = appStates(apps, [active("c1", "gmail"), active("c2", "googledrive")],
      [{ connectionId: "c1", tools: toolsOf("gmail") }, { connectionId: "c2", tools: ["GOOGLEDRIVE_FIND_FILE"] }], all);
    expect(states.gmail).toEqual({ state: "live", connectionId: "c1", grants: toolsOf("gmail") });
    expect(grantedAbilities(app("gmail"), states.gmail)).toEqual(app("gmail").abilities.map(ability => ability.id));
    expect(states.googledrive.state).toBe("live");
    expect(grantedAbilities(app("googledrive"), states.googledrive)).toEqual([]);
  });

  it("an active connection without grants is connected-ungranted, not live", () => {
    const states = appStates(apps, [active("t1", "trello")], [], all);
    expect(states.trello).toEqual({ state: "connected-ungranted", connectionId: "t1", grants: [] });
    expect(appStates(apps, [active("t1", "trello")], [{ connectionId: "t1", tools: [] }], all).trello.state).toBe("connected-ungranted");
    expect(appStates(apps, [{ id: "t1", toolkit: "trello", status: "INITIATED" }], [], all).trello)
      .toEqual({ state: "available", connectionId: null, grants: [] });
    expect(liveCount(states)).toBe(0);
  });

  it("with two accounts, the one the agent already uses wins", () => {
    const states = appStates(apps, [active("t1", "trello"), active("t2", "trello")], [{ connectionId: "t2", tools: ["TRELLO_ADD_CARDS"] }], all);
    expect(states.trello).toEqual({ state: "live", connectionId: "t2", grants: ["TRELLO_ADD_CARDS"] });
  });

  it("apps without a connectable toolkit are unavailable", () => {
    const states = appStates(apps, [], [], new Set([...all].filter(slug => slug !== "loomio")));
    expect(states.loomio.state).toBe("unavailable");
    expect(states.slack.state).toBe("available");
  });

  it("counts live apps", () => {
    const states = appStates([app("trello"), app("slack"), app("miro")], [active("t1", "trello"), active("s1", "slack"), active("m1", "miro")],
      [{ connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }, { connectionId: "s1", tools: ["SLACK_SEND_MESSAGE"] }], all);
    expect(liveCount(states)).toBe(2);
  });

  it("chips follow the apps' order and only granted abilities", () => {
    const states = appStates(apps, [active("t1", "trello")], [{ connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }], all);
    expect(appChips(apps, states).map(entry => entry.chip)).toEqual(["creates cards"]);
    const two = appStates(apps, [active("t1", "trello"), active("c1", "gmail")],
      [{ connectionId: "t1", tools: ["TRELLO_ADD_CARDS"] }, { connectionId: "c1", tools: ["GMAIL_SEND_EMAIL", "GMAIL_REPLY_TO_THREAD", "GMAIL_SEND_DRAFT"] }], all);
    expect(appChips(apps, two)).toEqual([{ app: "gmail", chip: "sends email" }, { app: "trello", chip: "creates cards" }]);
  });

  it("a fallback card is live and chips once its read-only tools are granted", () => {
    const notion = fallbackOnboardingApp("notion", "Notion", ["NOTION_SEARCH", "NOTION_FETCH_PAGE"]);
    const states = appStates([notion], [active("n1", "notion")], [{ connectionId: "n1", tools: ["NOTION_SEARCH", "NOTION_FETCH_PAGE"] }], new Set(["notion"]));
    expect(states.notion.state).toBe("live");
    expect(appChips([notion], states)).toEqual([{ app: "notion", chip: "reads Notion" }]);
  });
});

describe("startingTicks", () => {
  it("ticks every ability until the app holds a grant, then what it holds", () => {
    const trello = app("trello");
    expect(startingTicks(trello, undefined)).toEqual(["boards", "mine", "create", "move"]);
    expect(startingTicks(trello, { state: "connected-ungranted", connectionId: "t1", grants: [] })).toEqual(["boards", "mine", "create", "move"]);
    expect(startingTicks(trello, { state: "live", connectionId: "t1", grants: ["TRELLO_ADD_CARDS"] })).toEqual(["create"]);
  });
});

describe("grantTools", () => {
  it("replaces the app's ability tools and keeps tools granted elsewhere", () => {
    const trello = app("trello");
    expect(grantTools(trello, ["create"], ["TRELLO_GET_MEMBERS_ME_BOARDS", "TRELLO_DELETE_CARD"]))
      .toEqual(["TRELLO_DELETE_CARD", "TRELLO_ADD_CARDS"]);
    expect(grantTools(trello, [], [])).toEqual([]);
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
    rememberPending("u1", "trello", ["boards"]);
    expect(stored.has("nest:first-day-pending")).toBe(true);
    const url = new URL("https://nest.test/?status=failed&connected_account_id=x");
    expect(readProviderReturn("u1", url, apps)).toEqual({ app: "trello", abilityIds: ["boards"], outcome: "cancelled" });
    expect(readProviderReturn("u1", url, apps)).toBeNull();

    rememberPending("u1", "trello", ["boards"]);
    expect(readProviderReturn("u2", url, apps)).toBeNull();
    expect(readProviderReturn("u1", new URL("https://nest.test/?status=success&connected_account_id=x"), apps))
      .toEqual({ app: "trello", abilityIds: ["boards"], outcome: "success" });
  });

  it("ignores a pending note for an app that is no longer offered", () => {
    stored.set("nest:first-day-pending", JSON.stringify({ owner: "u1", app: "google", toolkit: "gmail", abilityIds: ["read-mail"] }));
    expect(readProviderReturn("u1", new URL("https://nest.test/?status=success"), apps)).toBeNull();
    expect(stored.has("nest:first-day-pending")).toBe(false);
    // An app the instance stopped offering since the sign-in started is ignored the same way.
    rememberPending("u1", "trello", ["boards"]);
    expect(readProviderReturn("u1", new URL("https://nest.test/?status=success"), [app("slack")])).toBeNull();
  });

  it("drops ability ids the app doesn't have", () => {
    stored.set("nest:first-day-pending", JSON.stringify({ owner: "u1", app: "trello", toolkit: "trello", abilityIds: ["boards", "read-mail"] }));
    expect(readProviderReturn("u1", new URL("https://nest.test/?status=success"), apps)).toEqual({ app: "trello", abilityIds: ["boards"], outcome: "success" });
  });
});

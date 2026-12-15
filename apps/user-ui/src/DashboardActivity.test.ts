import { describe, expect, it } from "vitest";
import type { DashboardActivity } from "@nest/schemas";
import { visibleRuns } from "./DashboardActivity";

const run = (id: string, channelId: string): DashboardActivity["runs"][number] =>
  ({ id, agent: "Robin-Agent", channelId, channelName: channelId, startedAt: 0, state: "working" });

describe("visibleRuns", () => {
  it("drops runs in chats the member can't see, such as the hidden first-look chat", () => {
    const runs = [run("r1", "main"), run("r2", "first-look"), run("r3", "unnamed")];
    // The visible chats by id; a visible chat whose label is empty still counts.
    const names = { main: "Robin-Agent", unnamed: "" };
    expect(visibleRuns(runs, names, "").map(each => each.id)).toEqual(["r1", "r3"]);
  });

  it("matches the query against the agent and the chat's name", () => {
    const runs = [run("r1", "main"), run("r2", "launch")];
    const names = { main: "Robin-Agent", launch: "Launch cards" };
    expect(visibleRuns(runs, names, "launch").map(each => each.id)).toEqual(["r2"]);
    expect(visibleRuns(runs, names, "ROBIN").map(each => each.id)).toEqual(["r1", "r2"]);
  });
});

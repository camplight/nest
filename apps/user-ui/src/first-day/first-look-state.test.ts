import { describe, expect, it } from "vitest";
import { ONBOARDING_APPS, ONBOARDING_ROUTINES, routinePrompt, type ScheduleView } from "@nest/schemas";
import { appStates } from "./connect-state";
import { routineRows } from "./first-look-state";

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

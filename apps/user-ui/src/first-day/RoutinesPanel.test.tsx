import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ONBOARDING_ROUTINES, routinePrompt, type OnboardingRoutineId, type ScheduleView } from "@nest/schemas";
import type { RoutineRow } from "./first-look-state";
import { RoutinesPanelView, toggleRoutine, type RoutinesFlows, type RoutinesPanelViewProps } from "./RoutinesPanel";

const noop = () => undefined;
const routine = ONBOARDING_ROUTINES[0]!;
const schedule = { id: "s1", version: 3, channelId: "c1", prompt: routinePrompt(routine) } as unknown as ScheduleView;
const row = (extra: Partial<RoutineRow> = {}): RoutineRow => ({ routine, schedule: null, blocked: null, ...extra });

function render(props: Partial<RoutinesPanelViewProps> = {}) {
  return renderToStaticMarkup(<RoutinesPanelView agentName="Robin-Agent" rows={[row()]} pending={new Set()} error={null} onToggle={noop} {...props} />);
}
const switchTag = (html: string) => /<button[^>]*role="switch"[^>]*>/.exec(html)?.[0] ?? "";

describe("RoutinesPanelView", () => {
  it("titles the panel and labels the switch with the routine", () => {
    const html = render();
    expect(html).toContain("Teach Robin-Agent a habit");
    expect(html).toContain("Things that happen on their own, in our chat.");
    expect(html).toContain(routine.description.replace(/'/g, "&#x27;"));
    expect(switchTag(html)).toContain(`aria-label="${routine.title}"`);
    expect(switchTag(html)).toContain('aria-checked="false"');
    expect(switchTag(html)).not.toContain("disabled");
  });

  it("dims a blocked routine and disables its switch", () => {
    const html = render({ rows: [row({ blocked: "needs Gmail + Drive + Slack" })] });
    expect(html).toContain("needs Gmail + Drive + Slack");
    expect(html).toContain("is-blocked");
    expect(switchTag(html)).toContain("disabled");
  });

  it("lets a blocked routine that is on be switched off", () => {
    const html = render({ rows: [row({ schedule, blocked: "needs Gmail" })] });
    expect(switchTag(html)).toContain('aria-checked="true"');
    expect(switchTag(html)).not.toContain("disabled");
  });

  it("disables a switch while its change is pending", () => {
    const html = render({ pending: new Set<OnboardingRoutineId>([routine.id]) });
    expect(switchTag(html)).toContain("disabled");
  });

  it("shows the error line", () => {
    expect(render({ error: "Couldn't change this routine. Try again." })).toMatch(/role="alert"[^>]*>Couldn(&#x27;|')t change this routine/);
  });
});

describe("toggleRoutine", () => {
  const fakes = (list: ScheduleView[] = []) => {
    const calls: string[] = [];
    const flows: { -readonly [K in keyof RoutinesFlows]: RoutinesFlows[K] } = {
      getAvailability: async () => ({ enabled: true } as never),
      getSchedules: async () => { calls.push("list"); return { schedules: list, agentMade: [], triggers: [] }; },
      createSchedule: async input => { calls.push(`create:${input.prompt === routinePrompt(routine)}:${input.channelId}:${input.agent}`); return schedule; },
      deleteSchedule: async (id, version) => { calls.push(`delete:${id}:${version}`); },
    };
    return { flows, calls };
  };

  it("creates a schedule in the chat, then re-reads the list", async () => {
    const { flows, calls } = fakes();
    const result = await toggleRoutine({ flows, row: row(), channelId: "c1", agentName: "Robin-Agent" });
    expect(calls).toEqual(["create:true:c1:Robin-Agent", "list"]);
    expect(result.error).toBeNull();
  });

  it("deletes the schedule at its version, then re-reads the list", async () => {
    const { flows, calls } = fakes();
    await toggleRoutine({ flows, row: row({ schedule }), channelId: "c1", agentName: "Robin-Agent" });
    expect(calls).toEqual(["delete:s1:3", "list"]);
  });

  it("reports the failure and still re-reads the list", async () => {
    const { flows, calls } = fakes([schedule]);
    flows.createSchedule = async () => { throw new Error(JSON.stringify({ error: "Nope" })); };
    const result = await toggleRoutine({ flows, row: row(), channelId: "c1", agentName: "Robin-Agent" });
    expect(result.error).toBe("Nope");
    expect(result.schedules).toEqual([schedule]);
    expect(calls).toEqual(["list"]);
  });
});

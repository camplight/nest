import { describe, expect, it } from "vitest";
import { MAX_SCHEDULE_PROMPT, ScheduleRuleSchema } from "./schedules";
import { ONBOARDING_APPS } from "./onboarding-apps";
import {
  FIRST_LOOK_HEADING,
  ONBOARDING_ROUTINES,
  firstLookKickoff,
  routineOfPrompt,
  routinePrompt,
} from "./onboarding-first-look";

describe("first look", () => {
  it("asks for a quick plain-text glance per connected app, read-only", () => {
    const text = firstLookKickoff(ONBOARDING_APPS.filter(a => a.id === "gmail" || a.id === "trello"));
    expect(text.split("\n")[0]).toBe(FIRST_LOOK_HEADING);
    expect(text).toContain("- gmail (Gmail)");
    expect(text).toContain("- trello (Trello)");
    expect(text).not.toContain("slack (Slack)");
    expect(text).toMatch(/read tools only/i);
    expect(text).toMatch(/at most one or two read calls per app/i);
    expect(text).toMatch(/within about a minute/i);
    expect(text).toContain("## <app id>\n<one-line headline>\n<one short sentence>");
    expect(text).toContain('"Nothing urgent"');
    expect(text).not.toMatch(/json-render|ActionButton/i);
  });

  it("needs no app named google", () => {
    for (const r of ONBOARDING_ROUTINES) for (const n of r.needs) expect(n.app).not.toBe("google");
  });

  it("names only abilities that exist and rules the schedule API accepts", () => {
    for (const r of ONBOARDING_ROUTINES) {
      expect(ScheduleRuleSchema.safeParse(r.rule).success).toBe(true);
      for (const n of r.needs) expect(ONBOARDING_APPS.find(a => a.id === n.app)!.abilities.some(b => b.id === n.ability)).toBe(true);
      expect(routineOfPrompt(routinePrompt(r))).toBe(r.id);
      expect(routinePrompt(r).length).toBeLessThanOrEqual(MAX_SCHEDULE_PROMPT);
    }
    expect(routineOfPrompt("Something else\nRoutine · Friday wrap-up")).toBeNull();
  });
});

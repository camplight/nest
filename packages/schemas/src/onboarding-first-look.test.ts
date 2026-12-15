import { describe, expect, it } from "vitest";
import { MAX_SCHEDULE_PROMPT, ScheduleRuleSchema } from "./schedules";
import { ONBOARDING_APPS } from "./onboarding-apps";
import { ONBOARDING_ROUTINES, routineOfPrompt, routinePrompt } from "./onboarding-first-look";

describe("onboarding routines", () => {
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

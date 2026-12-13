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
  it("asks for one json-render card per connected app, read-only", () => {
    const text = firstLookKickoff(ONBOARDING_APPS.filter(a => a.id === "google" || a.id === "trello"));
    expect(text.split("\n")[0]).toBe(FIRST_LOOK_HEADING);
    expect(text).toContain("google (Gmail + Drive)");
    expect(text).toContain("trello (Trello)");
    expect(text).not.toContain("slack (Slack)");
    expect(text).toMatch(/read tools only/i);
    expect(text).toContain("```json-render");
    expect(text).toMatch(/never a SecretInput/i);
    // Every card's buttons are named after its app, so an action reply's element id points at one card.
    expect(text).toContain('"children":["<app id>-act1"]},"<app id>-act1":{"type":"ActionButton"');
    expect(text).not.toMatch(/"act1"/);
    expect(text).toContain("trello-act1");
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

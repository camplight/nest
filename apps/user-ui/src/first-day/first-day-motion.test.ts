import { describe, expect, it } from "vitest";
import { INTRO, introChipDelay, introEnd, introWireDelay, planIntro } from "./first-day-motion";

describe("connect step intro", () => {
  it("draws the live apps' wires one after another once the cards have settled", () => {
    const plan = planIntro(["google", "trello"], 0, false)!;
    expect(plan).toEqual({ order: ["google", "trello"], start: INTRO.wiresAtMs });
    expect(introWireDelay(plan, 1) - introWireDelay(plan, 0)).toBe(INTRO.wireStepMs);
    // Each app's chips pop as its wire reaches the agent, in a short stagger.
    expect(introChipDelay(plan, 1, 0)).toBeGreaterThan(introWireDelay(plan, 1));
    expect(introChipDelay(plan, 1, 0)).toBeLessThan(introWireDelay(plan, 1) + INTRO.drawMs);
    expect(introChipDelay(plan, 1, 2) - introChipDelay(plan, 1, 0)).toBe(2 * INTRO.chipStepMs);
    expect(introEnd(plan)).toBe(INTRO.wiresAtMs + INTRO.wireStepMs + INTRO.drawMs);
  });

  it("starts soon when the connections load late, and not at all without live apps or with reduced motion", () => {
    expect(planIntro(["slack"], 2000, false)!.start).toBe(INTRO.minStartMs);
    expect(planIntro([], 0, false)).toBeNull();
    expect(planIntro(["slack"], 0, true)).toBeNull();
  });
});

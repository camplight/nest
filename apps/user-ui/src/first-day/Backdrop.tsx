import type { CSSProperties } from "react";
import { AnimatePresence, motion } from "motion/react";
import { agentColorHex, MASCOT_DEFAULT_COLORS, type AgentColor, type PersonalAgentSetup } from "@nest/schemas";
import type { FirstDayStep } from "./FirstDay";
import { EASE_OUT } from "./first-day-motion";
import { initialLook } from "./look-state";

/**
 * The colour of the agent glow: on the welcome and step 1 it follows the look being picked (or the saved
 * one when returning with Back); after step 1 it is the saved agent's colour. Always a #rrggbb hex.
 */
export function backdropColor(step: FirstDayStep | "welcome", picked: AgentColor | null, setup: Pick<PersonalAgentSetup, "character" | "color"> | null): string {
  const lookColor = picked ?? initialLook(setup?.character, setup?.color).color;
  if ((step === "connect" || step === "first-look") && setup) return agentColorHex(setup.color ?? MASCOT_DEFAULT_COLORS[setup.character]);
  return agentColorHex(lookColor);
}

/** Decorative soft glows behind every step: brand lime and sun drift on their own, the agent's colour crossfades as it changes. */
export function FirstDayBackdrop({ hex }: { hex: string }) {
  return <div className="first-day-backdrop" aria-hidden="true">
    <span className="first-day-glow is-lime" />
    <span className="first-day-glow is-sun" />
    {/* The drift lives on this wrapper, so a new colour fades in on the same path instead of restarting it. */}
    <span className="first-day-glow-drift">
      <AnimatePresence initial={false}>
        <motion.span key={hex} className="first-day-glow is-agent" data-glow={hex} style={{ "--glow": hex } as CSSProperties}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4, ease: EASE_OUT }} />
      </AnimatePresence>
    </span>
  </div>;
}

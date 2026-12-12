/**
 * Shared motion values for the first-day flow. Curves and durations follow the emil animation notes
 * (animate.md): strong ease-out for entering and exiting, strong ease-in-out for on-screen movement,
 * the iOS-like drawer curve for the phone sheet.
 */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
export const EASE_IN_OUT = [0.77, 0, 0.175, 1] as const;
export const EASE_DRAWER = [0.32, 0.72, 0, 1] as const;

/** The agent portrait shared by step 1's preview and step 2's agent, so it travels between the steps. */
export const FIRST_DAY_PORTRAIT_ID = "first-day-agent";

/** Step bodies rise this far as they fade in; small, so the eyes barely move. */
const STEP_RISE_PX = 8;

export type StepTransition = {
  initial: { opacity: number; y?: number };
  animate: { opacity: number; y?: number };
  exit: { opacity: number; transition: { duration: number; ease: typeof EASE_OUT } };
  transition: { duration: number; ease: typeof EASE_OUT };
};

/**
 * Motion props for a step body: the new step fades in with a small rise (250 ms) while the old one
 * fades out faster (150 ms) without moving. Reduced motion: opacity only, and instant.
 */
export function stepTransition(reduced: boolean): StepTransition {
  if (reduced) {
    const instant = { duration: 0, ease: EASE_OUT };
    return { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0, transition: instant }, transition: instant };
  }
  return {
    initial: { opacity: 0, y: STEP_RISE_PX },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } },
    transition: { duration: 0.25, ease: EASE_OUT },
  };
}

/** The shared portrait moves on screen, so ease-in-out; reduced motion makes it jump. */
export function portraitTransition(reduced: boolean) {
  return { layout: reduced ? { duration: 0 } : { duration: 0.35, ease: EASE_IN_OUT } };
}

/** The look preview crossfades: both looks briefly stacked, opacity only. */
export const LOOK_FADE = { duration: 0.18, ease: EASE_OUT } as const;

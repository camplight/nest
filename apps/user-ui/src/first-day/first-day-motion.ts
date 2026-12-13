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

/**
 * The connect step's opening: the cards cascade in (first-day.css), then each app that is already
 * live draws its wire into the agent, one after another, with its chips popping in as it lands.
 */
export const INTRO = {
  /** When the first wire starts drawing, counted from the step's first render (the cards have settled). */
  wiresAtMs: 560,
  /** The earliest a wire starts once the connections load later than that. */
  minStartMs: 120,
  /** Between one wire's start and the next. */
  wireStepMs: 160,
  /** One wire's draw-in (first-day.css `first-day-wire-draw`). */
  drawMs: 480,
  /** Between chips of the same app. */
  chipStepMs: 45,
} as const;

/** When each part of the intro runs, given the live apps in card order and when the wires start. */
export type IntroPlan = { order: string[]; start: number };

/** The wire for the `index`th live app starts drawing at this many ms after the plan was made. */
export const introWireDelay = (plan: IntroPlan, index: number) => plan.start + index * INTRO.wireStepMs;
/** Its chips start as the wire reaches the agent. */
export const introChipDelay = (plan: IntroPlan, index: number, chip: number) =>
  introWireDelay(plan, index) + Math.round(INTRO.drawMs * 0.7) + chip * INTRO.chipStepMs;
/** The whole intro is over once the last wire has drawn. */
export const introEnd = (plan: IntroPlan) => introWireDelay(plan, plan.order.length - 1) + INTRO.drawMs;

/**
 * The intro for a step whose connections just loaded `sinceMountMs` after it first rendered: null
 * under reduced motion or with nothing live, so nothing waits and the pulses run at once.
 */
export function planIntro(liveInOrder: string[], sinceMountMs: number, reduced: boolean): IntroPlan | null {
  if (reduced || !liveInOrder.length) return null;
  return { order: liveInOrder, start: Math.max(INTRO.minStartMs, INTRO.wiresAtMs - sinceMountMs) };
}

/** The look preview crossfades: both looks briefly stacked, opacity only. */
export const LOOK_FADE = { duration: 0.18, ease: EASE_OUT } as const;

/** The first sign-in greeting: when each part arrives (seconds), when it hands over to step 1, and how it lifts away. */
export const WELCOME = { firstWordS: 0.1, secondWordS: 0.35, subS: 0.9, beginS: 1.4, exitS: 0.4, riseY: 18, liftY: -24 } as const;

/**
 * Let's begin: the greeting steps back (opacity and scale, `fadeS`) while the agent hatches in the centre
 * (`popS` after `popDelayS`), then step 1 takes over at `handoverMs` and the portrait glides to its place.
 */
export const HATCH = { fadeS: 0.3, fadeScale: 0.94, popDelayS: 0.05, popS: 0.55, handoverMs: 620, imageS: 0.42, imageDelayS: 0.1 } as const;
/** Springy overshoot for the mascot popping inside the hatching circle. */
export const EASE_SPRING = [0.34, 1.56, 0.64, 1] as const;

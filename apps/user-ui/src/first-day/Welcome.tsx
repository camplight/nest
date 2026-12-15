import type { CSSProperties } from "react";
import { motion } from "motion/react";
import { agentColorHex, agentIcon, type OnboardingState } from "@nest/schemas";
import { EASE_OUT, HATCH, WELCOME } from "./first-day-motion";
import { LivelyStage, SharedPortrait } from "./LookPickers";
import type { Look } from "./look-state";

/** The greeting shows once, on a new member's takeover before their agent exists (a reload before Continue replays it). */
export function showsWelcome(mode: "takeover" | "layer", state: OnboardingState, startAt?: "connect"): boolean {
  return mode === "takeover" && !startAt && !state.setup?.agentId;
}

export function welcomeHeading(name: string): string {
  return name ? `Hello, ${name}.` : "Hello.";
}

/** "Hello, Manol." rises word by word, the sub-line fades in, then "Let's begin" waits for the member. */
export function WelcomeView({ name, onBegin, hatching = false, look }: { name: string; onBegin: () => void; hatching?: boolean; look?: Look }) {
  const heading = welcomeHeading(name);
  const space = heading.indexOf(" ");
  const words = space < 0 ? [heading] : [heading.slice(0, space), heading.slice(space + 1)];
  const delays = [WELCOME.firstWordS, WELCOME.secondWordS];
  return <section className="first-day-welcome" aria-labelledby="first-day-welcome-title">
    {/* Let's begin: the greeting steps back and fades while the agent hatches in the centre, then step 1 takes the portrait on. */}
    <motion.div className="first-day-welcome-greeting" animate={hatching ? { opacity: 0, scale: HATCH.fadeScale } : { opacity: 1, scale: 1 }}
      transition={{ duration: HATCH.fadeS, ease: EASE_OUT }} style={hatching ? { pointerEvents: "none" } : undefined}>
    <h1 id="first-day-welcome-title" tabIndex={-1}>
      {words.map((word, index) => <span key={index}>
        {index > 0 ? " " : null}
        <motion.span className="first-day-welcome-word" initial={{ opacity: 0, y: WELCOME.riseY }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: EASE_OUT, delay: delays[index] }}>{word}</motion.span>
      </span>)}
    </h1>
    <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5, ease: EASE_OUT, delay: WELCOME.subS }}>Welcome to Nest.</motion.p>
    <motion.div className="first-day-welcome-begin" initial={{ opacity: 0, y: WELCOME.riseY / 2 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: EASE_OUT, delay: WELCOME.beginS }}>
      <button type="button" className="onboarding-primary" onClick={onBegin}>Let&apos;s begin →</button>
    </motion.div>
    </motion.div>
    {hatching && look ? <motion.span className="first-day-hatch" aria-hidden="true" style={{ "--agent": agentColorHex(look.color) } as CSSProperties}
      initial={{ opacity: 0, scale: 0.2, rotate: 0 }}
      animate={{ opacity: 1, scale: [0.2, 1.12, 0.97, 1], rotate: [0, -6, 4, 0] }}
      transition={{ duration: HATCH.popS, delay: HATCH.popDelayS, ease: EASE_OUT, times: [0, 0.45, 0.72, 1], opacity: { duration: 0.12, delay: HATCH.popDelayS } }}>
      <LivelyStage look={look}>
        <SharedPortrait step="welcome" icon={agentIcon(look.character, look.color)} name={look.character} imageSize={176} pop
          style={{ width: 176, height: 176, background: "var(--nest-forest)" }} />
      </LivelyStage>
    </motion.span> : null}
  </section>;
}

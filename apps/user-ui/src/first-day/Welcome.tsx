import { motion } from "motion/react";
import type { OnboardingState } from "@nest/schemas";
import { EASE_OUT, WELCOME } from "./first-day-motion";

/** The greeting shows once, on a new member's takeover before their agent exists (a reload before Continue replays it). */
export function showsWelcome(mode: "takeover" | "layer", state: OnboardingState, startAt?: "connect"): boolean {
  return mode === "takeover" && !startAt && !state.setup?.agentId;
}

export function welcomeHeading(name: string): string {
  return name ? `Hello, ${name}.` : "Hello.";
}

/** "Hello, Manol." rises word by word, the sub-line fades in, then "Let's begin" waits for the member. */
export function WelcomeView({ name, onBegin }: { name: string; onBegin: () => void }) {
  const heading = welcomeHeading(name);
  const space = heading.indexOf(" ");
  const words = space < 0 ? [heading] : [heading.slice(0, space), heading.slice(space + 1)];
  const delays = [WELCOME.firstWordS, WELCOME.secondWordS];
  return <section className="first-day-welcome" aria-labelledby="first-day-welcome-title">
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
  </section>;
}

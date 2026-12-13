import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AGENT_COLORS,
  AgentCharacterSchema,
  agentColorHex,
  agentIcon,
  isCustomColor,
  type AgentCharacter,
  type AgentColor,
} from "@nest/schemas";
import { AvatarImage } from "../components/AgentAvatar";
import { EASE_SPRING, FIRST_DAY_PORTRAIT_ID, HATCH, LOOK_FADE, portraitTransition } from "./first-day-motion";
import { createTrailingCommit } from "./look-commit";
import { pickCharacter, pickColor, previewColor, type Look } from "./look-state";

const MASCOTS = AgentCharacterSchema.options;
/** Dragging in the native picker fires per tick; each commit recolours every mascot, so commits trail. */
const CUSTOM_COMMIT_MS = 120;

export function LookPortrait({ character, color, size }: { character: AgentCharacter; color: AgentColor; size: number }) {
  return <span className="agent-portrait" aria-hidden="true" style={{ width: size, height: size }}>
    <AvatarImage icon={agentIcon(character, color)} name={character} size={size} />
  </span>;
}

/**
 * The agent portrait that travels between the steps on one shared layout id. The id goes on the portrait
 * itself, never on a wrapper that runs its own transform (the connect step's wiggle). Within a step it
 * never animates its own layout (`layoutDependency` is the step, fixed while the step shows): only the
 * hand-over between steps moves it. Motion skips a hand-over between two portraits with the same
 * dependency, so each step passes its own `step`.
 * With `fade`, a new look crossfades over the old one: both stacked in the portrait, opacity only.
 */
export function SharedPortrait({ step, icon, name, imageSize, style, fade = false, pop = false }: { step: "welcome" | "personalise" | "connect" | "first-look"; icon: string; name: string; imageSize: number; style?: CSSProperties; fade?: boolean; pop?: boolean }) {
  const reduced = useReducedMotion() ?? false;
  const avatar = <AvatarImage icon={icon} name={name} size={imageSize} />;
  // The hatching mascot pops inside its circle with a springy overshoot (the circle itself only ever moves by layout).
  const image = pop ? <motion.span className="first-day-portrait-look" initial={{ scale: 0.3 }} animate={{ scale: 1 }}
    transition={{ duration: HATCH.imageS, delay: HATCH.imageDelayS, ease: EASE_SPRING }}>{avatar}</motion.span> : avatar;
  return <motion.span className="agent-portrait first-day-shared-portrait" aria-hidden="true" style={style}
    layoutId={FIRST_DAY_PORTRAIT_ID} data-layout-id={FIRST_DAY_PORTRAIT_ID} layoutDependency={step}
    layoutCrossfade={false} transition={portraitTransition(reduced)}>
    {fade ? <AnimatePresence initial={false}>
      <motion.span key={icon} className="first-day-portrait-look" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={LOOK_FADE}>{image}</motion.span>
    </AnimatePresence> : image}
  </motion.span>;
}

/**
 * The step-1 preview's stage: a glow in the agent's colour breathing behind the portrait, the portrait
 * floating gently, and a little bounce whenever the look changes. Motion is CSS (first-day.css), off under
 * reduced motion; the bounce is a short WAAPI scale on the wrapper, never on the shared portrait itself.
 */
export function LivelyStage({ look, children }: { look: Pick<Look, "character" | "color">; children: ReactNode }) {
  const react = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  const reduced = useReducedMotion() ?? false;
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const node = react.current;
    if (reduced || !node || typeof node.animate !== "function") return;
    const bounce = node.animate([{ transform: "scale(1)" }, { transform: "scale(1.06)", offset: 0.4 }, { transform: "scale(0.98)", offset: 0.75 }, { transform: "scale(1)" }],
      { duration: 380, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    return () => bounce.cancel();
  }, [look.character, look.color]);
  return <span className="first-day-stage">
    <span className="first-day-halo" aria-hidden="true" />
    <span className="first-day-react" ref={react}><span className="first-day-float">{children}</span></span>
  </span>;
}

/** The seventh swatch: a visually hidden native colour input inside a label styled as a swatch. */
function CustomSwatch({ look, onLook }: { look: Look; onLook: (next: Look) => void }) {
  const custom = isCustomColor(look.color);
  const [live, setLive] = useState(agentColorHex(look.color));
  const latest = useRef({ look, onLook });
  latest.current = { look, onLook };
  const commit = useRef(createTrailingCommit<AgentColor>(value => latest.current.onLook(pickColor(latest.current.look, value)), CUSTOM_COMMIT_MS));
  useEffect(() => { if (!commit.current.hasPending()) setLive(agentColorHex(look.color)); }, [look.color]);
  useEffect(() => commit.current.flush, []);

  // Never disabled while a save runs: that would close the open native picker mid-drag.
  return <label className="first-day-custom-swatch" title="Custom colour" data-pressed={custom ? "true" : "false"}
    style={custom ? { background: live } : undefined}>
    <input type="color" className="first-day-visually-hidden" aria-label="Custom colour" value={live}
      aria-describedby={custom ? "first-day-custom-selected" : undefined}
      onChange={event => { const value = event.target.value.toLowerCase() as AgentColor; setLive(value); commit.current.push(value); }}
      onBlur={commit.current.flush} />
    {custom ? <span id="first-day-custom-selected" className="first-day-visually-hidden">Selected</span> : null}
  </label>;
}

/** The mascot and colour pickers, shared by step 1 and the agent's Appearance setting. */
export function LookPickers({ look, busy, onLook }: { look: Look; busy: boolean; onLook: (next: Look) => void }) {
  return <>
    <fieldset className="first-day-picker">
      <legend>Choose a mascot</legend>
      <div className="first-day-mascots">
        {MASCOTS.map((id, index) => <button key={id} type="button" aria-label={`Mascot ${index + 1}`} aria-pressed={look.character === id} disabled={busy} onClick={() => onLook(pickCharacter(look, id))}
          style={{ "--pick-index": index } as CSSProperties}>
          <LookPortrait character={id} color={previewColor(look, id)} size={52} />
        </button>)}
      </div>
    </fieldset>
    <fieldset className="first-day-picker">
      <legend>Choose a colour</legend>
      <div className="first-day-swatches">
        {AGENT_COLORS.map((swatch, index) => <button key={swatch.id} type="button" aria-label={swatch.label} title={swatch.label} aria-pressed={look.color === swatch.id} disabled={busy}
          style={{ background: swatch.hex, "--pick-index": index } as CSSProperties} onClick={() => onLook(pickColor(look, swatch.id))} />)}
        <CustomSwatch look={look} onLook={onLook} />
      </div>
    </fieldset>
  </>;
}

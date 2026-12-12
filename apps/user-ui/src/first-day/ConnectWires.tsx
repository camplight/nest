import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { agentColorHex, type AgentColor, type OnboardingApp, type OnboardingAppId } from "@nest/schemas";
import type { AppStates } from "./connect-state";
import { wireAnchors, wirePath } from "./wire-geometry";

/** Below this width the cards stack under the avatar, so there are no wires (matches first-day.css). */
export const NARROW_QUERY = "(max-width: 720px)";
/** One pulse trip plus its rest, in seconds (first-day.css `first-day-wire-pulse`). */
const PULSE_SECONDS = 2.6;
/** Spreads the pulses over the cycle, so live wires never march in step. */
const PULSE_STEP_SECONDS = 0.37;

const useClientLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** True only when the media query reports a narrow screen; without `matchMedia` (static render) it is a wide one. */
export function isNarrow(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(NARROW_QUERY).matches;
  } catch {
    return false;
  }
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(isNarrow);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(NARROW_QUERY);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return narrow;
}

export type ConnectWiresProps = {
  apps: OnboardingApp[];
  states: AppStates | null;
  color: AgentColor;
  /** The positioned element the SVG fills; wire coordinates are relative to it. */
  containerRef: RefObject<HTMLElement>;
  /** Each app's card, by app id. */
  cardRefs: RefObject<Map<OnboardingAppId, HTMLElement>>;
  avatarRef: RefObject<HTMLElement>;
  /** The app that just went live: its wire draws in instead of pulsing. */
  justConnected: OnboardingAppId | null;
};

/** Decorative wires from each app card to the avatar: faint and dashed until live, then solid in the agent's colour with a pulse. */
export function ConnectWires({ apps, states, color, containerRef, cardRefs, avatarRef, justConnected }: ConnectWiresProps) {
  const narrow = useNarrow();
  const svgRef = useRef<SVGSVGElement>(null);
  const appKey = apps.map(app => app.id).join(" ");

  // Writes `d` straight onto the paths: scrolling a sticky avatar re-measures every frame, which shouldn't re-render.
  const measure = useCallback(() => {
    const svg = svgRef.current;
    const container = containerRef.current;
    const avatar = avatarRef.current;
    if (!svg || !container || !avatar) return;
    const origin = container.getBoundingClientRect();
    const target = avatar.getBoundingClientRect();
    const paths = [...svg.querySelectorAll<SVGPathElement>("path[data-app], path[data-pulse]")];
    const shapes = paths.map(path => {
      const card = cardRefs.current?.get((path.dataset.app ?? path.dataset.pulse) as OnboardingAppId);
      if (!card) return null;
      const [anchor] = wireAnchors([card.getBoundingClientRect()], target, origin);
      return wirePath(anchor.from, anchor.to);
    });
    paths.forEach((path, index) => {
      const shape = shapes[index];
      if (shape) path.setAttribute("d", shape);
      else path.removeAttribute("d");
    });
  }, [containerRef, avatarRef, cardRefs]);

  // After every render: a path that just mounted (a new pulse, a redrawn wire) needs its shape.
  useClientLayoutEffect(() => { if (!narrow) measure(); });

  useEffect(() => {
    if (narrow) return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => { frame = 0; measure(); });
    };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    for (const node of [containerRef.current, avatarRef.current, ...(cardRefs.current?.values() ?? [])])
      if (node) observer?.observe(node);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, { capture: true });
    };
  }, [narrow, appKey, measure, containerRef, avatarRef, cardRefs]);

  if (narrow) return null;
  const stroke = agentColorHex(color);
  return <svg ref={svgRef} className="first-day-wires" aria-hidden="true" focusable="false">
    {apps.map((app, index) => {
      const live = states?.[app.id]?.state === "live";
      const drawing = live && app.id === justConnected;
      return <Fragment key={app.id}>
        <path data-app={app.id} data-live={String(live)}
          className={`first-day-wire${live ? " is-live" : ""}${drawing ? " is-drawing" : ""}`}
          pathLength={drawing ? 1 : undefined} style={live ? { stroke } : undefined} />
        {live && !drawing ? <path data-pulse={app.id} className="first-day-wire-pulse" pathLength={100}
          style={{ stroke, animationDelay: `-${((index * PULSE_STEP_SECONDS) % PULSE_SECONDS).toFixed(2)}s` }} /> : null}
      </Fragment>;
    })}
  </svg>;
}

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { agentColorHex, type AgentColor, type OnboardingApp, type OnboardingAppId } from "@nest/schemas";
import type { AppStates } from "./connect-state";
import { nextWireGeometry, wireAnchors, type WireAnchor } from "./wire-geometry";

/** Below this width the cards stack under the avatar, so there are no wires (matches first-day.css). */
export const NARROW_QUERY = "(max-width: 720px)";
/** One pulse trip plus its rest, in seconds (first-day.css `first-day-wire-pulse`). */
const PULSE_SECONDS = 2.6;
/** Spreads the pulses over the cycle, so live wires never march in step. */
const PULSE_STEP_SECONDS = 0.37;

/**
 * The fur colour of each mascot's uncoloured art (`design/avatars/<character>.png`), for agents without a colour.
 * Presets where a coloured render matches the art; otherwise sampled from the art.
 */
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
  /** The agent's colour; null (no colour saved) uses the theme accent, since the plain art's own colours can be near-black. */
  color: AgentColor | null;
  /** The positioned element the SVG fills; wire coordinates are relative to it. */
  containerRef: RefObject<HTMLElement>;
  /** Each app's card, by app id. */
  cardRefs: RefObject<Map<OnboardingAppId, HTMLElement>>;
  /** What the wires aim at: the agent portrait's wrapper, whose box stays put while the portrait itself moves by transform. */
  avatarRef: RefObject<HTMLElement>;
  /** The app that just went live: its wire draws in instead of pulsing. */
  justConnected: OnboardingAppId | null;
};

/** Decorative wires from each app card to the avatar: faint and dashed until live, then solid in the agent's colour with a pulse. */
export function ConnectWires({ apps, states, color, containerRef, cardRefs, avatarRef, justConnected }: ConnectWiresProps) {
  const narrow = useNarrow();
  const svgRef = useRef<SVGSVGElement>(null);
  // The last measured `d` per app: a card briefly missing keeps its wire, and a path that just mounted gets its shape.
  const geometry = useRef<Partial<Record<OnboardingAppId, string>>>({});
  const appKey = apps.map(app => app.id).join(" ");

  // Writes `d` straight onto the paths: scrolling a sticky avatar re-measures every frame, which shouldn't re-render.
  const measure = useCallback(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const paths = [...svg.querySelectorAll<SVGPathElement>("path[data-app], path[data-pulse]")];
    const container = containerRef.current;
    const avatar = avatarRef.current;
    if (container && avatar) {
      // Every read first, then the writes, so measuring forces at most one layout.
      const origin = container.getBoundingClientRect();
      const target = avatar.getBoundingClientRect();
      const anchors: Partial<Record<OnboardingAppId, WireAnchor | null>> = {};
      for (const path of paths) {
        const id = (path.dataset.app ?? path.dataset.pulse) as OnboardingAppId;
        if (id in anchors) continue;
        const card = cardRefs.current?.get(id);
        anchors[id] = card ? wireAnchors([card.getBoundingClientRect()], target, origin)[0] : null;
      }
      geometry.current = nextWireGeometry(geometry.current, anchors);
    }
    for (const path of paths) {
      const shape = geometry.current[(path.dataset.app ?? path.dataset.pulse) as OnboardingAppId];
      if (shape && path.getAttribute("d") !== shape) path.setAttribute("d", shape);
    }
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
  const stroke = color ? agentColorHex(color) : "var(--nest-accent)";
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

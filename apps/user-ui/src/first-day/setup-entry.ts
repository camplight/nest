import type { OnboardingState } from "@nest/schemas";

type Flow = OnboardingState["flow"];
export type SetupEntry = "finish-setup" | "connect-apps" | null;

/**
 * The workspace's way back into the first-day flow, shared by the sidebar setup card, the
 * account menu and the tour trigger. "finish-setup": the card and a "Finish setup" menu item;
 * "connect-apps": only a "Connect your apps" menu item; null: nothing (flow off, or no agent
 * and nothing to finish).
 */
export function setupEntry(flow: Flow, hasPersonalAgent: boolean): SetupEntry {
  if (!flow) return null;
  // A new member lands here only when the takeover couldn't open (a shared link, a failed load).
  if (flow.offerFinish || flow.eligible) return "finish-setup";
  return hasPersonalAgent ? "connect-apps" : null;
}

/**
 * Where a provider sign-in return carrying this member's first-day note goes. "takeover" for
 * new members, "layer" (at the connect step) for everyone else with an agent; null means no
 * first-day view can take it, so the note is forgotten and project returns route as usual.
 */
export function firstDayReturnRoute({ pending, flow, hasPersonalAgent, linked }: {
  pending: boolean;
  flow: Flow;
  hasPersonalAgent: boolean;
  /** A shared or channel link is being opened, which wins over the takeover. */
  linked: boolean;
}): "takeover" | "layer" | null {
  if (!pending || !flow) return null;
  if (flow.eligible && !linked) return "takeover";
  return hasPersonalAgent ? "layer" : null;
}

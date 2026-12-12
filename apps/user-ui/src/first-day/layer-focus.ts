/** What can take Tab focus inside a layer or sheet. */
export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The element Tab should move to so focus stays inside: wraps at either end, and brings focus that
 * is elsewhere (the page behind, a heading) back in. Null leaves the browser's own Tab alone.
 */
export function focusTrapTarget<T>(items: T[], active: unknown, backwards: boolean): T | null {
  if (!items.length) return null;
  const first = items[0], last = items[items.length - 1];
  const inside = items.includes(active as T);
  if (backwards) return !inside || active === first ? last : null;
  return !inside || active === last ? first : null;
}

/** Escape closes the layer (never the takeover), and only when no app sheet is open: the sheet's own Escape wins. */
export function escapeCloses(mode: "takeover" | "layer", sheetOpen: boolean): boolean {
  return mode === "layer" && !sheetOpen;
}

/**
 * Spread onto an element that is leaving (a step fading out, a sheet closing): `inert` takes it out of
 * focus and clicks. React 18 has no `inert` prop, so it goes out as a plain attribute.
 */
export function inertWhile(leaving: boolean): Record<string, string> {
  return leaving ? { inert: "" } : {};
}

/** False for elements inside a leaving (inert) step or sheet; the focus trap and Escape skip those. */
export function outsideInert(node: Element): boolean {
  return !node.closest("[inert]");
}

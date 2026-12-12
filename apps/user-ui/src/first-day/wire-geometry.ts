/** A point in the wires' SVG, in CSS pixels from the container's top-left corner. */
export type WirePoint = { x: number; y: number };
/**
 * A wire from a card's right-centre (`from`) to the avatar's ring (`to`). `hubX` is where the curve
 * ends: from there the wire runs straight into the ring, clear of what sits beside the avatar.
 */
export type WireAnchor = { from: WirePoint; to: WirePoint; hubX: number };
/** The parts of a `DOMRect` the geometry reads. */
export type WireBox = Pick<DOMRectReadOnly, "left" | "top" | "width" | "height">;

const round = (value: number) => Math.round(value * 10) / 10;
/** Wire ends spread this far (as a share of the radius) above and below the ring's centre line. */
const MAX_SPREAD = 0.55;

/**
 * Each card's right-centre, and where its wire meets the avatar's round portrait, relative to `origin`.
 * Cards come in screen order; their ends are spaced evenly down the ring's left side in that order,
 * so wires never cross or bunch. A missing card (`null`) keeps its slot but gets no anchor. The curve
 * ends at `hub`'s left edge (the agent column), or at the ring when no hub is given or it lies further right.
 */
export function wireAnchors(cards: (WireBox | null)[], avatar: WireBox, origin: WireBox, hub?: WireBox): (WireAnchor | null)[] {
  const radius = avatar.width / 2;
  const centre = { x: avatar.left + radius - origin.left, y: avatar.top + avatar.height / 2 - origin.top };
  const limit = radius * MAX_SPREAD;
  return cards.map((card, index) => {
    if (!card) return null;
    const from = { x: card.left + card.width - origin.left, y: card.top + card.height / 2 - origin.top };
    const dy = cards.length > 1 ? limit * (2 * index / (cards.length - 1) - 1) : 0;
    const to = { x: centre.x - Math.sqrt(radius * radius - dy * dy), y: centre.y + dy };
    const hubX = hub ? Math.min(hub.left - origin.left, to.x) : to.x;
    return { from: { x: round(from.x), y: round(from.y) }, to: { x: round(to.x), y: round(to.y) }, hubX: round(hubX) };
  });
}

/**
 * A cubic Bézier from `from` to the hub at `to`'s height, with horizontal control points halfway
 * across, then a straight run into `to`. Without a separate hub it is one curve with control points
 * 45% in from each end.
 */
export function wirePath(from: WirePoint, to: WirePoint, hubX: number = to.x): string {
  const start = `M${round(from.x)} ${round(from.y)}`;
  if (hubX >= to.x) {
    const pull = (to.x - from.x) * 0.45;
    return `${start} C${round(from.x + pull)} ${round(from.y)} ${round(to.x - pull)} ${round(to.y)} ${round(to.x)} ${round(to.y)}`;
  }
  const pull = (hubX - from.x) * 0.5;
  return `${start} C${round(from.x + pull)} ${round(from.y)} ${round(hubX - pull)} ${round(to.y)} ${round(hubX)} ${round(to.y)} L${round(to.x)} ${round(to.y)}`;
}

/**
 * The wires' next `d` by id: a measured anchor redraws its wire; an id without one (its card is
 * momentarily missing, say between a ref detaching and re-attaching) keeps its last shape.
 */
export function nextWireGeometry<Id extends string>(previous: Partial<Record<Id, string>>,
  anchorsById: Partial<Record<Id, WireAnchor | null>>): Partial<Record<Id, string>> {
  const next: Partial<Record<Id, string>> = { ...previous };
  for (const [id, anchor] of Object.entries(anchorsById) as [Id, WireAnchor | null | undefined][])
    if (anchor) next[id] = wirePath(anchor.from, anchor.to, anchor.hubX);
  return next;
}

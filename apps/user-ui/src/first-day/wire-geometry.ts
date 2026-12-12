/** A point in the wires' SVG, in CSS pixels from the container's top-left corner. */
export type WirePoint = { x: number; y: number };
export type WireAnchor = { from: WirePoint; to: WirePoint };
/** The parts of a `DOMRect` the geometry reads. */
export type WireBox = Pick<DOMRectReadOnly, "left" | "top" | "width" | "height">;

const round = (value: number) => Math.round(value * 10) / 10;

/** Each card's right-centre and the avatar's left-centre, relative to `origin`. */
export function wireAnchors(cards: WireBox[], avatar: WireBox, origin: WireBox): WireAnchor[] {
  const to = { x: round(avatar.left - origin.left), y: round(avatar.top + avatar.height / 2 - origin.top) };
  return cards.map(card => ({
    from: { x: round(card.left + card.width - origin.left), y: round(card.top + card.height / 2 - origin.top) },
    to: { ...to },
  }));
}

/** A cubic Bézier from `from` to `to` whose horizontal control points sit 45% of the gap in from each end. */
export function wirePath(from: WirePoint, to: WirePoint): string {
  const pull = (to.x - from.x) * 0.45;
  return `M${round(from.x)} ${round(from.y)} C${round(from.x + pull)} ${round(from.y)} ${round(to.x - pull)} ${round(to.y)} ${round(to.x)} ${round(to.y)}`;
}

/**
 * The wires' next `d` by id: a measured anchor redraws its wire; an id without one (its card is
 * momentarily missing, say between a ref detaching and re-attaching) keeps its last shape.
 */
export function nextWireGeometry<Id extends string>(previous: Partial<Record<Id, string>>,
  anchorsById: Partial<Record<Id, WireAnchor | null>>): Partial<Record<Id, string>> {
  const next: Partial<Record<Id, string>> = { ...previous };
  for (const [id, anchor] of Object.entries(anchorsById) as [Id, WireAnchor | null | undefined][])
    if (anchor) next[id] = wirePath(anchor.from, anchor.to);
  return next;
}

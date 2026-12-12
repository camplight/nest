import { describe, expect, it } from "vitest";
import { nextWireGeometry, wireAnchors, wirePath, type WireAnchor } from "./wire-geometry";

const rect = (x: number, y: number, width: number, height: number) =>
  ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height }) as DOMRect;

describe("wire geometry", () => {
  it("wire geometry follows card positions", () => {
    // Avatar: a 120 px ring centred at (560, 100); cards centred at y 30 and 110.
    const anchors = wireAnchors([rect(0, 0, 300, 60), rect(0, 80, 300, 60)], rect(500, 40, 120, 120), rect(0, 0, 800, 400));
    expect(anchors.map(anchor => anchor!.from)).toEqual([{ x: 300, y: 30 }, { x: 300, y: 110 }]);
    // Two ends sit at the spread's limits: 0.55 of the 60 px radius above and below the centre.
    expect(anchors.map(anchor => anchor!.to.y)).toEqual([67, 133]);
    expect(anchors[1]!.to.x).toBeCloseTo(560 - Math.sqrt(60 * 60 - 33 * 33), 1);
    expect(anchors.every(anchor => anchor!.hubX === anchor!.to.x)).toBe(true);
    expect(wirePath({ x: 0, y: 0 }, { x: 100, y: 50 })).toBe("M0 0 C45 0 55 50 100 50");
  });

  it("spaces wire ends evenly down the ring's left side, in card order", () => {
    const cards = [0, 100, 200, 300, 400, 500].map(y => rect(0, y, 300, 60));
    const anchors = wireAnchors(cards, rect(600, 200, 136, 136), rect(0, 0, 900, 600));
    const ys = anchors.map(anchor => anchor!.to.y);
    const gaps = ys.slice(1).map((y, index) => y - ys[index]);
    for (const gap of gaps) expect(gap).toBeCloseTo(68 * 0.55 * 2 / 5, 0);
    for (const { to } of anchors.map(anchor => anchor!)) {
      expect(Math.abs(to.y - 268)).toBeLessThanOrEqual(68 * 0.55 + 0.1);
      expect(to.x).toBeLessThan(668);
    }
  });

  it("ends the curve at the agent column and runs straight into the ring", () => {
    const [anchor] = wireAnchors([rect(0, 300, 300, 60)], rect(600, 100, 120, 120), rect(0, 0, 900, 600), rect(500, 80, 320, 400)) as [WireAnchor];
    expect(anchor.hubX).toBe(500);
    const path = wirePath(anchor.from, anchor.to, anchor.hubX);
    expect(path).toBe(`M300 330 C400 330 400 ${anchor.to.y} 500 ${anchor.to.y} L${anchor.to.x} ${anchor.to.y}`);
  });

  it("measures relative to the origin", () => {
    const [anchor] = wireAnchors([rect(110, 220, 300, 60)], rect(610, 260, 120, 120), rect(100, 200, 800, 400)) as [WireAnchor];
    expect(anchor.from).toEqual({ x: 310, y: 50 });
    expect(anchor.to).toEqual({ x: 510, y: 120 });
  });

  it("keeps a missing card's slot so the other ends don't move", () => {
    const anchors = wireAnchors([rect(0, 0, 300, 60), null, rect(0, 160, 300, 60)], rect(500, 40, 120, 120), rect(0, 0, 800, 400));
    expect(anchors[1]).toBeNull();
    expect(anchors.map(anchor => anchor?.to.y ?? null)).toEqual([67, null, 133]);
  });

  it("keeps a wire's last shape while its card is missing and updates the ones measured", () => {
    const previous = { trello: "M0 0 C45 0 55 50 100 50", slack: "M1 1 C1 1 1 1 1 1" };
    const next = nextWireGeometry(previous, { trello: null, slack: { from: { x: 0, y: 10 }, to: { x: 200, y: 110 }, hubX: 200 }, miro: null });
    expect(next).toEqual({ trello: "M0 0 C45 0 55 50 100 50", slack: "M0 10 C90 10 110 110 200 110" });
    expect(previous.slack).toBe("M1 1 C1 1 1 1 1 1");
  });
});

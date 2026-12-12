import { describe, expect, it } from "vitest";
import { nextWireGeometry, wireAnchors, wirePath } from "./wire-geometry";

const rect = (x: number, y: number, width: number, height: number) =>
  ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height }) as DOMRect;

describe("wire geometry", () => {
  it("wire geometry follows card positions", () => {
    const anchors = wireAnchors([rect(0, 0, 300, 60), rect(0, 80, 300, 60)], rect(500, 40, 120, 120), rect(0, 0, 800, 400));
    expect(anchors.map(anchor => anchor.from)).toEqual([{ x: 300, y: 30 }, { x: 300, y: 110 }]);
    expect(anchors.map(anchor => anchor.to)).toEqual([{ x: 500, y: 100 }, { x: 500, y: 100 }]);
    expect(wirePath({ x: 0, y: 0 }, { x: 100, y: 50 })).toBe("M0 0 C45 0 55 50 100 50");
  });

  it("measures relative to the origin", () => {
    const [anchor] = wireAnchors([rect(110, 220, 300, 60)], rect(610, 260, 120, 120), rect(100, 200, 800, 400));
    expect(anchor).toEqual({ from: { x: 310, y: 50 }, to: { x: 510, y: 120 } });
  });

  it("keeps a wire's last shape while its card is missing and updates the ones measured", () => {
    const previous = { trello: "M0 0 C45 0 55 50 100 50", slack: "M1 1 C1 1 1 1 1 1" };
    const next = nextWireGeometry(previous, { trello: null, slack: { from: { x: 0, y: 10 }, to: { x: 200, y: 110 } }, miro: null });
    expect(next).toEqual({ trello: "M0 0 C45 0 55 50 100 50", slack: "M0 10 C90 10 110 110 200 110" });
    expect(previous.slack).toBe("M1 1 C1 1 1 1 1 1");
  });
});

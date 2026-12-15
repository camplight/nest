import { describe, expect, it } from "vitest";
import { isFurPixel, recolourPixels, recolouredAvatar } from "./avatar-recolour";

const lightnessOf = (r: number, g: number, b: number) => (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
const hueOf = (r: number, g: number, b: number) => {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (!d) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};
const fakeImage = {} as HTMLImageElement;

describe("recolouring", () => {
  it("fur pixels move and eyes, pupils and the circle stay", () => {
    expect(isFurPixel(145, 215, 103)).toBe(true);
    expect(isFurPixel(250, 250, 250)).toBe(false);
    expect(isFurPixel(5, 5, 5)).toBe(false);
    expect(isFurPixel(2, 24, 20)).toBe(false);
    const px = [[145, 215, 103, 255], [250, 250, 250, 255], [5, 5, 5, 255], [2, 24, 20, 255]];
    const data = new Uint8ClampedArray(px.flat());
    const before = Array.from(data);
    recolourPixels(data, "#1e3a8a");
    expect(Array.from(data.slice(4))).toEqual(before.slice(4));
    expect(data[3]).toBe(255);
    const target = hueOf(0x1e, 0x3a, 0x8a);
    const got = hueOf(data[0], data[1], data[2]);
    const diff = Math.abs(got - target);
    expect(Math.min(diff, 360 - diff)).toBeLessThan(5);
    const expected = Math.min(1, Math.max(0, lightnessOf(145, 215, 103) + (lightnessOf(0x1e, 0x3a, 0x8a) - 0.55) * 0.9));
    expect(Math.abs(lightnessOf(data[0], data[1], data[2]) - expected)).toBeLessThan(0.02);
  });

  it("dedupes concurrent recolours", async () => {
    let calls = 0;
    const load = async () => { calls += 1; return fakeImage; };
    // No canvas in node: both reject, but only one load may run while in flight.
    const [a, b] = await Promise.allSettled([
      recolouredAvatar("pom", "#ff4fa3", load),
      recolouredAvatar("pom", "#ff4fa3", load),
    ]);
    expect(calls).toBe(1);
    expect(a.status).toBe(b.status);
  });

  it("shares one successful recolour and serves later calls from the cache", async () => {
    let loads = 0;
    const load = async () => { loads += 1; return fakeImage; };
    const draw = async () => "data:image/png;base64,AAAA";
    const [a, b] = await Promise.all([
      recolouredAvatar("pip", "#abcdef", load, draw),
      recolouredAvatar("pip", "#abcdef", load, draw),
    ]);
    expect(a).toMatch(/^data:image\/png/);
    expect(b).toBe(a);
    expect(await recolouredAvatar("pip", "#abcdef", load, draw)).toBe(a);
    expect(loads).toBe(1);
  });

  it("falls back when the canvas is unavailable", async () => {
    let calls = 0;
    const load = async () => { calls += 1; return fakeImage; };
    await expect(recolouredAvatar("moss", "#123456", load)).rejects.toBeTruthy();
    await expect(recolouredAvatar("moss", "#123456", load)).rejects.toBeTruthy();
    expect(calls).toBe(2);
  });
});

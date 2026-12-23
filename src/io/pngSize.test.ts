import { describe, expect, it } from "vitest";
import { pngSize } from "./exportSvg";

const LIMIT = 4096 * 4096;

describe("PNG export size", () => {
  it("stays under the iPad's pixel limit at any shape, keeping the proportions", () => {
    for (const [width, height] of [[2000, 2000], [2048, 2048], [2100, 2970], [5000, 5000], [500, 6000], [6000, 200], [1333, 4001]]) {
      const s = pngSize({ width, height }, LIMIT);
      expect(s.width * s.height).toBeLessThanOrEqual(LIMIT);
      expect(Math.abs(s.height - (s.width * height) / width)).toBeLessThan(1.5 * Math.max(1, height / width));
    }
  });

  it("keeps the full size where there is no such limit", () => {
    expect(pngSize({ width: 5000, height: 5000 }, Infinity)).toEqual({ width: 6000, height: 6000 });
    expect(pngSize({ width: 600, height: 300 }, Infinity)).toEqual({ width: 2000, height: 1000 });
  });
});

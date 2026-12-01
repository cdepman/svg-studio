import { parseSimpleD, pathsBounds, pathsToD, ellipsePath } from "./pathGeom";

describe("parseSimpleD", () => {
  it("parses absolute and relative commands and closes paths", () => {
    const sp = parseSimpleD("M0 0 L10 0 l0 10 H0 Z m20 20 c0 -5 10 -5 10 0 Z")!;
    expect(sp.length).toBe(2);
    expect(sp[0].closed).toBe(true);
    expect(sp[0].segs.map((s) => [s.x, s.y])).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(sp[1].segs[0]).toMatchObject({ x: 20, y: 20, ox: 0, oy: -5 });
    expect(sp[1].segs[1]).toMatchObject({ x: 30, y: 20, ix: 0, iy: -5 });
  });
  it("defers arcs to the full parser", () => {
    expect(parseSimpleD("M0 0 A5 5 0 0 1 10 0")).toBeNull();
  });
  it("round-trips through pathsToD", () => {
    const d = pathsToD([ellipsePath(50, 50, 20, 10)]);
    const again = pathsToD(parseSimpleD(d)!);
    expect(again).toBe(d);
  });
  it("computes exact curve bounds", () => {
    const b = pathsBounds([ellipsePath(50, 50, 20, 10)])!;
    expect(b.x).toBeCloseTo(30);
    expect(b.w).toBeCloseTo(40);
    expect(b.h).toBeCloseTo(20);
  });
});

import { booleanOp, containsPoint, fitCurve, parsePathData, pathArea } from "./paperOps";
import { rectPath } from "../model/pathGeom";
import { IDENTITY } from "../model/matrix";

describe("paperOps", () => {
  it("parses path data including arcs", () => {
    const sp = parsePathData("M0 0 L10 0 L10 10 Z M20 20 A5 5 0 1 0 30 20");
    expect(sp.length).toBe(2);
    expect(sp[0].closed).toBe(true);
    expect(sp[0].segs.length).toBe(3);
  });

  it("unites two overlapping squares into one outline", () => {
    const a = { paths: [rectPath(0, 0, 10, 10)], fillRule: "nonzero" as const, m: IDENTITY };
    const b = { paths: [rectPath(5, 0, 10, 10)], fillRule: "nonzero" as const, m: IDENTITY };
    const [res] = booleanOp("unite", [a, b]);
    expect(res.length).toBe(1);
    expect(pathArea(res)).toBeCloseTo(150, 3);
  });

  it("subtracts front from back, leaving a hole", () => {
    const back = { paths: [rectPath(0, 0, 20, 20)], fillRule: "nonzero" as const, m: IDENTITY };
    const front = { paths: [rectPath(5, 5, 10, 10)], fillRule: "nonzero" as const, m: IDENTITY };
    const [res] = booleanOp("subtract", [back, front]);
    expect(res.length).toBe(2);
    expect(containsPoint(res, "nonzero", { x: 10, y: 10 })).toBe(false);
    expect(containsPoint(res, "nonzero", { x: 2, y: 2 })).toBe(true);
  });

  it("divide returns separate pieces", () => {
    const a = { paths: [rectPath(0, 0, 10, 10)], fillRule: "nonzero" as const, m: IDENTITY };
    const b = { paths: [rectPath(5, 0, 10, 10)], fillRule: "nonzero" as const, m: IDENTITY };
    expect(booleanOp("divide", [a, b]).length).toBe(3);
  });

  it("fits a few curves through many freehand points", () => {
    const pts = Array.from({ length: 100 }, (_, i) => ({ x: Math.cos(i / 16) * 50, y: Math.sin(i / 16) * 50 }));
    const sp = fitCurve(pts, true, 2);
    expect(sp.segs.length).toBeLessThan(20);
    expect(sp.closed).toBe(true);
  });
});

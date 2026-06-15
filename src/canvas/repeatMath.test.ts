import { describe, expect, it } from "vitest";
import {
  instanceLocalTransform,
  instanceOpacity,
  instanceTransform,
  maxAbsScale,
  paintOrder,
  repivotParams,
  seamTuckPairs,
  subsetIndices,
} from "./repeatMath";
import type { RepeatParams } from "../types";

const base: RepeatParams = {
  count: 8,
  angleOffset: 0,
  radiusOffset: 100,
  sourceRotation: 0,
  sourceScale: 1,
  orientationMode: "rotateWithCircle",
  scaleStep: 0,
  opacityStep: 0,
  paintOffset: 0,
  tuck: false,
  seamBlend: 2,
};

describe("instanceTransform", () => {
  it("places copies on evenly-spaced spokes (count 8 => 45deg step)", () => {
    expect(instanceTransform(base, 0)).toBe(
      "rotate(0) translate(100,0) rotate(0) scale(1)"
    );
    expect(instanceTransform(base, 1)).toBe(
      "rotate(45) translate(100,0) rotate(0) scale(1)"
    );
    expect(instanceTransform(base, 2)).toBe(
      "rotate(90) translate(100,0) rotate(0) scale(1)"
    );
  });

  it("rotateWithCircle: local orientation is constant (faces outward)", () => {
    const p = { ...base, sourceRotation: 10 };
    expect(instanceTransform(p, 3)).toContain("rotate(135) translate(100,0) rotate(10)");
  });

  it("keepUpright: cancels the spoke angle so screen orientation is constant", () => {
    const p: RepeatParams = { ...base, orientationMode: "keepUpright", sourceRotation: 0 };
    // copy i: placement rotate(45*i), local rotate(-45*i) -> net upright
    expect(instanceTransform(p, 1)).toBe(
      "rotate(45) translate(100,0) rotate(-45) scale(1)"
    );
    expect(instanceTransform(p, 2)).toBe(
      "rotate(90) translate(100,0) rotate(-90) scale(1)"
    );
  });

  it("scaleStep applies progressively and may be negative", () => {
    const p = { ...base, scaleStep: 0.5 };
    expect(instanceTransform(p, 2)).toContain("scale(2)");
    const n = { ...base, scaleStep: -0.25 };
    // i=1: scale = 1 + 1*(-0.25) = 0.75
    expect(instanceTransform(n, 1)).toContain("scale(0.75)");
  });

  it("radiusOffset 0 stacks all copies at the center", () => {
    const p = { ...base, radiusOffset: 0 };
    for (const i of [0, 3, 7]) {
      expect(instanceTransform(p, i)).toContain("translate(0,0)");
    }
  });
});

describe("instanceOpacity", () => {
  it("steps and clamps to [0,1]", () => {
    expect(instanceOpacity(base, 5)).toBe(1);
    expect(instanceOpacity({ ...base, opacityStep: -0.2 }, 2)).toBeCloseTo(0.6);
    expect(instanceOpacity({ ...base, opacityStep: -0.5 }, 10)).toBe(0);
    expect(instanceOpacity({ ...base, opacityStep: 0.5 }, 10)).toBe(1);
  });
});

describe("paintOrder (seam relocation)", () => {
  it("is the identity order at offset 0", () => {
    expect(paintOrder(8, 0)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
  it("rotates the z-order without changing geometry", () => {
    expect(paintOrder(8, 3)).toEqual([3, 4, 5, 6, 7, 0, 1, 2]);
  });
  it("wraps negative and out-of-range offsets", () => {
    expect(paintOrder(8, -1)).toEqual([7, 0, 1, 2, 3, 4, 5, 6]);
    expect(paintOrder(8, 10)).toEqual([2, 3, 4, 5, 6, 7, 0, 1]);
  });
});

describe("maxAbsScale", () => {
  it("is 1 with no scale step", () => {
    expect(maxAbsScale(base)).toBe(1);
  });
  it("finds the largest magnitude across copies", () => {
    expect(maxAbsScale({ ...base, count: 4, scaleStep: 0.5 })).toBe(2.5); // 1+3*0.5
    expect(maxAbsScale({ ...base, count: 4, scaleStep: -1 })).toBe(2); // |1-3|
  });
  it("folds in the uniform sourceScale", () => {
    expect(maxAbsScale({ ...base, sourceScale: 1.5 })).toBe(1.5);
    expect(maxAbsScale({ ...base, count: 4, scaleStep: 0.5, sourceScale: 2 })).toBe(5); // 2.5*2
  });
});

describe("sourceScale", () => {
  it("scales every copy uniformly in its local transform", () => {
    expect(instanceLocalTransform({ ...base, sourceScale: 2 }, 0)).toContain("scale(2)");
  });
});

describe("seamTuckPairs (local seam tuck)", () => {
  it("lifts the wrap copy (paint order's first) over the top copy (its last)", () => {
    // offset 0 → order [0..7]; wrap copy 0 is painted first (underneath), the
    // seam neighbour 7 is painted last (on top). Depth 1 fixes just that seam.
    expect(seamTuckPairs(8, 0, 1)).toEqual([{ top: 0, mask: 7 }]);
  });

  it("follows paintOffset: the wrap copy is whichever is painted first", () => {
    // offset 3 → order [3,4,5,6,7,0,1,2]; wrap copy = 3, top copy = 2.
    expect(seamTuckPairs(8, 3, 1)).toEqual([{ top: 3, mask: 2 }]);
  });

  it("depth>1 covers deeper top neighbours, always lifting the SAME wrap copy", () => {
    // Never pairs two already-consistent copies, so it can't invert a good
    // junction — every pair shares the wrap copy and masks a top-of-stack copy.
    expect(seamTuckPairs(8, 0, 3)).toEqual([
      { top: 0, mask: 7 },
      { top: 0, mask: 6 },
      { top: 0, mask: 5 },
    ]);
  });

  it("clamps depth to count-1 and to at least 1", () => {
    expect(seamTuckPairs(4, 0, 99)).toEqual([
      { top: 0, mask: 3 },
      { top: 0, mask: 2 },
      { top: 0, mask: 1 },
    ]);
    expect(seamTuckPairs(4, 0, 0)).toEqual([{ top: 0, mask: 3 }]);
  });

  it("has no seam to fix below two copies", () => {
    expect(seamTuckPairs(1, 0, 2)).toEqual([]);
    expect(seamTuckPairs(0, 0, 2)).toEqual([]);
  });
});

describe("subsetIndices", () => {
  it("returns all indices when count <= cap", () => {
    expect(subsetIndices(5, 24)).toEqual([0, 1, 2, 3, 4]);
  });
  it("returns an evenly-spaced, deduped subset capped at `cap`", () => {
    const s = subsetIndices(128, 24);
    expect(s.length).toBeLessThanOrEqual(24);
    expect(s[0]).toBe(0);
    // strictly increasing
    for (let i = 1; i < s.length; i++) expect(s[i]).toBeGreaterThan(s[i - 1]);
    // every index in range
    expect(Math.max(...s)).toBeLessThan(128);
  });
});

describe("repivotParams", () => {
  // Copy 0's anchor in world space, from a layer's params + center + scale.
  const anchor = (p: RepeatParams, center: { x: number; y: number }, scale: number) => {
    const a = (p.angleOffset * Math.PI) / 180;
    return {
      x: center.x + scale * p.radiusOffset * Math.cos(a),
      y: center.y + scale * p.radiusOffset * Math.sin(a),
    };
  };

  it("re-pivoting onto the layer's own center is the identity", () => {
    const p = { ...base, angleOffset: 30, radiusOffset: 120, sourceRotation: 15 };
    const center = { x: 50, y: -20 };
    const r = repivotParams(p, center, 1, center);
    expect(r.center).toEqual(center);
    expect(r.params.radiusOffset).toBeCloseTo(120);
    expect(r.params.angleOffset).toBeCloseTo(30);
    expect(r.params.sourceRotation).toBeCloseTo(15);
  });

  it("keeps copy 0's world anchor fixed while moving the center to the pivot", () => {
    const p = { ...base, angleOffset: 40, radiusOffset: 80 };
    const center = { x: 200, y: 100 };
    const pivot = { x: 0, y: 0 };
    const before = anchor(p, center, 1);
    const r = repivotParams(p, center, 1, pivot);
    const after = anchor(r.params, r.center, 1);
    expect(r.center).toEqual(pivot);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("accounts for the layer's uniform scale (radius is stored pre-scale)", () => {
    const p = { ...base, angleOffset: 0, radiusOffset: 0 };
    const center = { x: 100, y: 0 };
    const r = repivotParams(p, center, 2, { x: 0, y: 0 });
    // anchor sits 100 world units from the pivot; stored radius is 100 / scale
    expect(r.params.radiusOffset).toBeCloseTo(50);
    const after = anchor(r.params, r.center, 2);
    expect(after.x).toBeCloseTo(100);
    expect(after.y).toBeCloseTo(0);
  });

  it("rotateWithCircle: compensates sourceRotation so copy 0's orientation is unchanged", () => {
    const p: RepeatParams = { ...base, angleOffset: 10, radiusOffset: 50, sourceRotation: 5 };
    const center = { x: 0, y: 100 };
    const r = repivotParams(p, center, 1, { x: 0, y: 0 });
    // world rotation of copy 0 = angleOffset + sourceRotation must be conserved
    expect(r.params.angleOffset + r.params.sourceRotation).toBeCloseTo(10 + 5);
  });

  it("keepUpright: sourceRotation is already spoke-independent and stays put", () => {
    const p: RepeatParams = { ...base, orientationMode: "keepUpright", angleOffset: 10, radiusOffset: 50, sourceRotation: 25 };
    const r = repivotParams(p, { x: 0, y: 100 }, 1, { x: 0, y: 0 });
    expect(r.params.sourceRotation).toBe(25);
  });

  it("layer drawn exactly at the pivot: radius 0, angle kept, orientation unchanged", () => {
    const p = { ...base, angleOffset: 70, radiusOffset: 0, sourceRotation: 12 };
    const center = { x: 5, y: 5 };
    const r = repivotParams(p, center, 1, center);
    expect(r.params.radiusOffset).toBe(0);
    expect(r.params.angleOffset).toBe(70);
    expect(r.params.sourceRotation).toBeCloseTo(12);
  });

  it("two layers re-pivoted to a shared center revolve in lockstep (composite repeat)", () => {
    // A petal layer at the flower center and a stroke drawn 100px to its right.
    const flower = { p: { ...base, count: 1, radiusOffset: 0 }, c: { x: 300, y: 300 } };
    const stroke = { p: { ...base, count: 1, radiusOffset: 0 }, c: { x: 400, y: 300 } };
    const pivot = { x: 300, y: 300 };
    const rf = repivotParams(flower.p, flower.c, 1, pivot);
    const rs = repivotParams(stroke.p, stroke.c, 1, pivot);
    // The flower already pivots there (identity); the stroke's ring now revolves
    // around the flower center through its own spot.
    expect(rf.center).toEqual(pivot);
    expect(rf.params.radiusOffset).toBe(0);
    expect(rs.center).toEqual(pivot);
    expect(rs.params.radiusOffset).toBeCloseTo(100);
    expect(rs.params.angleOffset).toBeCloseTo(0);
  });
});

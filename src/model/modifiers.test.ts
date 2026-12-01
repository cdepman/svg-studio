import { describe, expect, it } from "vitest";
import { apply } from "./matrix";
import { countCopies, expandCopies, transformModifiers } from "./modifiers";
import { newModifier } from "./defaults";
import { translate, scale } from "./matrix";
import type { EchoModifier, Modifier, RadialModifier, ScatterModifier } from "./types";

const base = { x: -10, y: -110, w: 20, h: 20 }; // center (0,-100)
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

function radial(over: Partial<RadialModifier> = {}): RadialModifier {
  return { ...(newModifier("radial", { center: { x: 0, y: -100 }, w: 20, h: 20 }) as RadialModifier), center: { x: 0, y: 0 }, ...over };
}

describe("radial", () => {
  it("places copies evenly around the center", () => {
    const copies = expandCopies([radial({ count: 4 })], base);
    expect(copies).toHaveLength(4);
    const pts = copies.map((c) => apply(c.m, { x: 0, y: -100 }));
    near(pts[1].x, 100);
    near(pts[1].y, 0);
    near(pts[2].y, 100);
    near(pts[3].x, -100);
  });

  it("push moves copies outward along the spoke", () => {
    const [c] = expandCopies([radial({ count: 1, radius: 50 })], base);
    const p = apply(c.m, { x: 0, y: -100 });
    near(p.x, 0);
    near(p.y, -150);
  });

  it("upright copies translate without rotating", () => {
    const copies = expandCopies([radial({ count: 4, rotateCopies: false })], base);
    for (const c of copies) {
      near(c.m[0], 1);
      near(c.m[1], 0);
    }
    const p = apply(copies[1].m, { x: 0, y: -100 });
    near(p.x, 100);
    near(p.y, 0);
  });

  it("mirror flips every other copy", () => {
    const copies = expandCopies([radial({ count: 4, mirror: true })], base);
    const det = (m: number[]) => m[0] * m[3] - m[1] * m[2];
    expect(copies.map((c) => Math.sign(det(c.m)))).toEqual([1, -1, 1, -1]);
  });

  it("disabled modifiers are skipped", () => {
    expect(expandCopies([radial({ enabled: false })], base)).toHaveLength(1);
  });
});

describe("stacking", () => {
  it("echo then radial multiplies copies", () => {
    const echo = { ...(newModifier("echo", { center: { x: 0, y: -100 }, w: 20, h: 20 }) as EchoModifier), count: 3 };
    const mods: Modifier[] = [echo, radial({ count: 6 })];
    expect(expandCopies(mods, base)).toHaveLength(18);
    expect(countCopies(mods)).toBe(18);
  });

  it("echo ramps tint and keeps the original on top", () => {
    const echo = { ...(newModifier("echo", { center: { x: 0, y: -100 }, w: 20, h: 20 }) as EchoModifier), count: 3 };
    const copies = expandCopies([echo], base);
    expect(copies[2].tint).toBeNull(); // original drawn last
    expect(copies[0].tint?.amount).toBeCloseTo(0.6);
  });

  it("scatter is deterministic for a seed", () => {
    const sc = { ...(newModifier("scatter", { center: { x: 0, y: 0 }, w: 20, h: 20 }) as ScatterModifier), seed: 42 };
    const a = expandCopies([sc], base).map((c) => c.m);
    const b = expandCopies([sc], base).map((c) => c.m);
    expect(a).toEqual(b);
    expect(a).toHaveLength(sc.count + 1);
  });
});

describe("transformModifiers", () => {
  it("moves and scales ring centers with the node", () => {
    const [r] = transformModifiers([radial({ radius: 10 })], scale(2)) as RadialModifier[];
    near(r.radius, 20);
    const [m] = transformModifiers([radial()], translate(5, 7)) as RadialModifier[];
    near(m.center.x, 5);
    near(m.center.y, 7);
  });
});

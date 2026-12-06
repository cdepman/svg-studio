import { describe, expect, it } from "vitest";
import { apply } from "./matrix";
import { countCopies, expandCopies, ripplePhase, transformModifiers } from "./modifiers";
import { defaultEchoMotion, defaultMotion, newModifier } from "./defaults";
import { echoPose, nodeHasEchoMotion } from "./echoMotion";
import { translate, scale } from "./matrix";
import type { EchoModifier, EchoMotion, Modifier, Motion, RadialModifier, ScatterModifier } from "./types";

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

  it("echo spacing packs copies along the same trail", () => {
    const mk = (over: Partial<EchoModifier>) => ({ ...(newModifier("echo", { center: { x: 0, y: -100 }, w: 20, h: 20 }) as EchoModifier), originalOnTop: false, scale: 1, dx: 10, dy: 0, ...over });
    const loose = expandCopies([mk({ count: 3, spacing: 1 })], base).map((c) => apply(c.m, { x: 0, y: -100 }).x);
    const tight = expandCopies([mk({ count: 3, spacing: 0.25 })], base).map((c) => apply(c.m, { x: 0, y: -100 }).x);
    near(loose[2], 20);
    near(tight[2], 5);
    const legacy = mk({ count: 3 });
    delete legacy.spacing;
    near(apply(expandCopies([legacy], base)[2].m, { x: 0, y: -100 }).x, 20);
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

describe("ripplePhase", () => {
  it("never runs a single lopsided wave around the ring", () => {
    // Radiate offsets sum to zero for any wave count except ±1 (mod n).
    for (const n of [2, 3, 4, 5, 6, 8, 12]) {
      const ph = Array.from({ length: n }, (_, j) => ripplePhase(j, n));
      let sx = 0;
      let sy = 0;
      ph.forEach((p, j) => {
        const a = (2 * Math.PI * j) / n;
        const w = Math.sin(2 * Math.PI * (0.3 - p));
        sx += Math.cos(a) * w;
        sy += Math.sin(a) * w;
      });
      expect(Math.hypot(sx, sy)).toBeLessThan(1e-9);
    }
  });
  it("alternates copies on an even ring", () => {
    expect(Array.from({ length: 8 }, (_, j) => ripplePhase(j, 8))).toEqual([0, 0.5, 0, 0.5, 0, 0.5, 0, 0.5]);
  });
});

describe("echo motion", () => {
  const mk = () => ({ ...(newModifier("echo", { center: { x: 0, y: -100 }, w: 20, h: 20 }) as EchoModifier), originalOnTop: false, scale: 1, dx: 10, dy: 0, count: 3, spacing: 1 });
  const em = (over: Partial<EchoMotion>): Motion => ({ ...defaultMotion(), echo: { ...defaultEchoMotion(), ...over } });
  const tip = (mods: Modifier[], motion: Motion, phase: number) => apply(echoPose(mods, motion, base, phase)[2], { x: 0, y: -100 });

  it("circle orbit turns the trail around the source", () => {
    const motion = em({ orbit: "cw" });
    near(tip([mk()], motion, 0).x, 20);
    near(tip([mk()], motion, 0.25).y, -80); // pointing down after a quarter turn
    near(tip([mk()], motion, 0.5).x, -20);
  });

  it("glides return to rest at the end of the loop", () => {
    const motion = em({ spacingTo: 0.5 });
    near(tip([mk()], motion, 0.5).x, 10);
    near(tip([mk()], motion, 0.999999).x, 20);
  });

  it("is off without an echo motion", () => {
    expect(nodeHasEchoMotion([mk()], defaultMotion())).toBe(false);
    expect(nodeHasEchoMotion([mk()], em({ orbit: "swing" }))).toBe(true);
  });
});

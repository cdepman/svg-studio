import { beforeEach, describe, expect, it } from "vitest";
import { useDocStore } from "../store/docStore";
import { defaultStyle, newGroup, newModifier, newPath } from "../model/defaults";
import { baseBounds } from "../model/bounds";
import { boxCenter } from "../model/pathGeom";
import { expandCopies } from "../model/modifiers";
import { apply, multiply } from "../model/matrix";
import type { EchoModifier, Mat, Modifier, Pt, RadialModifier, SceneNode, Seg } from "../model/types";
import { selectTool, selectionFrame } from "./selectTool";
import type { ToolEvent } from "./types";

const ds = () => useDocStore.getState();
const ev = (p: Pt, handle: string | null = null): ToolEvent => ({
  p, screen: p, pressure: 0.5, pointerType: "pen", target: { topId: null, leafId: null, copy: null, handle }, taps: 1, alt: false, shift: false, k: 1,
});
const seg = (x: number, y: number): Seg => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0 });
/** A lopsided triangle, so its box center moves as it turns. */
const triangle = (id: string, modifiers: Modifier[] = []): SceneNode => ({
  ...newPath([{ closed: true, segs: [seg(0, 0), seg(40, 0), seg(0, 80)] }], defaultStyle()),
  id,
  modifiers,
});
const ring = (over: Partial<RadialModifier> = {}): RadialModifier => ({
  ...(newModifier("radial", { center: { x: 20, y: 40 }, w: 40, h: 80 }) as RadialModifier),
  center: { x: 20, y: 200 },
  count: 6,
  ...over,
});
const load = (nodes: SceneNode[], select: string[]) => {
  ds().newDocument();
  ds().commit((d) => ({ ...d, children: nodes }));
  ds().select(select);
};
/** Drag the blue knob a quarter turn clockwise. */
const quarterTurn = () => {
  const c = boxCenter(selectionFrame(ds().doc, ds().selection)!);
  selectTool.down(ev({ x: c.x, y: c.y - 60 }, "rotate"));
  selectTool.move(ev({ x: c.x + 60, y: c.y }));
  selectTool.up(ev({ x: c.x + 60, y: c.y }));
};
const node = (i = 0) => ds().doc.children[i];
const copies = (n: SceneNode): Mat[] => expandCopies(n.modifiers, baseBounds(ds().doc, n)!).map((c) => multiply(c.m, n.transform));
const near = (a: Pt, b: Pt) => {
  expect(a.x).toBeCloseTo(b.x, 4);
  expect(a.y).toBeCloseTo(b.y, 4);
};

describe("the blue turn knob", () => {
  beforeEach(() => ds().newDocument());

  it("turns every copy in place and leaves the ring where it is", () => {
    load([triangle("a", [ring()])], ["a"]);
    const before = copies(node());
    quarterTurn();
    expect((node().modifiers[0] as RadialModifier).center).toEqual({ x: 20, y: 200 });
    const after = copies(node());
    const mid = { x: 20, y: 40 }; // middle of the shape's box
    before.forEach((m, i) => {
      near(apply(after[i], mid), apply(m, mid));
      const turned = Math.atan2(after[i][1], after[i][0]) - Math.atan2(m[1], m[0]);
      expect(Math.cos(turned)).toBeCloseTo(0, 5);
    });
  });

  it.each([["pushed out", { radius: 150 }], ["mirrored", { mirror: true }], ["kept upright", { rotateCopies: false }]])("holds a %s ring steady", (_, over) => {
    load([triangle("a", [ring(over)])], ["a"]);
    const c = boxCenter(baseBounds(ds().doc, node())!);
    const places = () => expandCopies(node().modifiers, baseBounds(ds().doc, node())!).map((k) => apply(k.m, c));
    const before = places();
    quarterTurn();
    near(boxCenter(baseBounds(ds().doc, node())!), c);
    places().forEach((p, i) => near(p, before[i]));
  });

  it("turns an echo trail that sits inside the ring", () => {
    const echo = { ...(newModifier("echo", { center: { x: 20, y: 40 }, w: 40, h: 80 }) as EchoModifier), dx: 10, dy: 0 };
    load([triangle("a", [echo, ring()])], ["a"]);
    quarterTurn();
    const m = node().modifiers[0] as EchoModifier;
    near({ x: m.dx, y: m.dy }, { x: 0, y: 10 });
  });

  it("turns the right way inside a moved, scaled and flipped group", () => {
    const g = { ...newGroup([triangle("a", [ring()])], "g"), id: "g", transform: [-2, 0, 0, 2, 300, 50] as Mat };
    load([g], ["a"]);
    const c = boxCenter(selectionFrame(ds().doc, ["a"])!);
    quarterTurn();
    const a = (node() as Extract<SceneNode, { type: "group" }>).children[0];
    near(apply(multiply(g.transform, a.transform), { x: 20, y: 40 }), c);
    // The corner that was up and to the right is now down and to the right.
    near(apply(multiply(g.transform, a.transform), { x: 0, y: 0 }), { x: c.x + 80, y: c.y + 40 });
    expect((a.modifiers[0] as RadialModifier).center).toEqual({ x: 20, y: 200 });
  });

  it("still turns plain shapes together, about their shared middle", () => {
    const b = { ...triangle("b"), transform: [1, 0, 0, 1, 200, 0] as Mat };
    load([triangle("a"), b], ["a", "b"]);
    quarterTurn();
    near(apply(node(0).transform, { x: 20, y: 40 }), { x: 120, y: -60 });
    near(apply(node(1).transform, { x: 20, y: 40 }), { x: 120, y: 140 });
  });

  it("is one undo step", () => {
    load([triangle("a", [ring()])], ["a"]);
    const before = node();
    quarterTurn();
    ds().undo();
    expect(node()).toEqual(before);
  });
});

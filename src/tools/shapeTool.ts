// Shape tool: drag out an ellipse, rectangle, star or polygon. Drag starts at
// the shape's center, which suits radial work. Hold Shift (or the on-screen
// puck) for a perfect square or circle.
import type { Pt, Subpath } from "../model/types";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { defaultStyle, newPath } from "../model/defaults";
import { ellipsePath, rectPath, starPath } from "../model/pathGeom";
import { useOverlay, type Tool } from "./types";

let start: Pt | null = null;

/** Shift, or a finger on the modifier puck, keeps the shape's width and height equal. */
const constrained = (shift: boolean) => shift || useUiStore.getState().modHeld;

export function shapeFor(a: Pt, b: Pt, constrain = false): Subpath {
  const s = useUiStore.getState().settings;
  let rx = Math.abs(b.x - a.x);
  let ry = Math.abs(b.y - a.y);
  if (constrain) rx = ry = Math.max(rx, ry);
  switch (s.shapeKind) {
    case "rect":
      return rectPath(a.x - rx, a.y - ry, rx * 2, ry * 2);
    case "star":
      return starPath(a.x, a.y, Math.hypot(rx, ry), s.starPoints, Math.hypot(rx, ry) * 0.45);
    case "polygon":
      return starPath(a.x, a.y, Math.hypot(rx, ry), s.starPoints);
    default:
      return ellipsePath(a.x, a.y, rx, ry);
  }
}

export const shapeTool: Tool = {
  down(e) {
    start = e.p;
  },
  move(e) {
    if (!start) return;
    useOverlay.getState().set({ shape: shapeFor(start, e.p, constrained(e.shift)) });
  },
  up(e) {
    if (!start) return;
    const a = start;
    start = null;
    useOverlay.getState().set({ shape: null });
    if (Math.hypot(e.p.x - a.x, e.p.y - a.y) * e.k < 6) return;
    const s = useUiStore.getState().settings;
    const kind = s.shapeKind;
    useDocStore.getState().addNodes([newPath([shapeFor(a, e.p, constrained(e.shift))], defaultStyle(s.fill), kind[0].toUpperCase() + kind.slice(1))]);
  },
  cancel() {
    start = null;
    useOverlay.getState().set({ shape: null });
  },
};

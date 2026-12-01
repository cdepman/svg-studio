// Pencil: draw freehand with Apple Pencil, get clean editable Bezier curves.
//   shape: the loop you draw becomes a closed, filled shape (monad building)
//   brush: a pressure-sensitive ribbon, filled
//   line:  an open stroke
import { getStroke } from "perfect-freehand";
import type { Pt, Subpath } from "../model/types";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { defaultStyle, newPath, strokeStyle } from "../model/defaults";
import { fitCurve, simplifyPaths } from "../geometry/paperOps";
import { polygonPath } from "../model/pathGeom";
import { useOverlay, type Tool, type ToolEvent } from "./types";

let pts: (Pt & { pressure: number })[] = [];
let active = false;

function addPoint(e: ToolEvent) {
  const last = pts[pts.length - 1];
  // Skip sub-pixel jitter; it only adds anchors.
  if (last && Math.hypot(e.p.x - last.x, e.p.y - last.y) * e.k < 0.75) return;
  pts.push({ x: e.p.x, y: e.p.y, pressure: e.pressure || 0.5 });
}

export function brushOutline(points: (Pt & { pressure: number })[], size: number, pressure: boolean): Pt[] {
  const outline = getStroke(
    points.map((p) => [p.x, p.y, pressure ? p.pressure : 0.5]),
    { size, thinning: pressure ? 0.6 : 0, smoothing: 0.6, streamline: 0.4, simulatePressure: false, last: true }
  );
  return outline.map(([x, y]) => ({ x, y }));
}

export const pencilTool: Tool = {
  down(e) {
    pts = [];
    active = true;
    addPoint(e);
    const s = useUiStore.getState().settings;
    useOverlay.getState().set({ stroke: { pts: [...pts], closed: s.pencilMode === "shape", width: s.pencilMode === "line" ? s.lineWidth : 1.5 / e.k } });
  },
  move(e) {
    if (!active) return;
    addPoint(e);
    const cur = useOverlay.getState().stroke;
    useOverlay.getState().set({ stroke: cur ? { ...cur, pts: [...pts] } : null });
  },
  up(e) {
    if (!active) return;
    active = false;
    addPoint(e);
    useOverlay.getState().set({ stroke: null });
    if (pts.length < 3) return;
    const ui = useUiStore.getState();
    const s = ui.settings;
    // Tolerance is set in screen pixels so smoothing feels the same at any zoom.
    const tol = Math.max(0.5, s.smoothing) / e.k;
    let paths: Subpath[];
    let name: string;
    let style;
    if (s.pencilMode === "brush") {
      const outline = brushOutline(pts, s.brushSize, s.pressure);
      if (outline.length < 3) return;
      paths = simplifyPaths([polygonPath(outline)], tol * 0.5);
      style = defaultStyle(s.fill);
      name = "Brush";
    } else if (s.pencilMode === "line") {
      paths = [fitCurve(pts, false, tol)];
      style = strokeStyle(s.stroke, s.lineWidth);
      name = "Line";
    } else {
      paths = [fitCurve(pts, true, tol)];
      style = defaultStyle(s.fill);
      name = "Shape";
    }
    const node = newPath(paths, style, name);
    useDocStore.getState().addNodes([node]);
  },
  cancel() {
    active = false;
    pts = [];
    useOverlay.getState().set({ stroke: null });
  },
};

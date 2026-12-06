// Pen: tap for a corner, drag for a smooth anchor, tap the first anchor to
// close. With Apple Pencil hover the next segment previews before you touch.
import type { Seg } from "../model/types";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { defaultStyle, newPath, strokeStyle } from "../model/defaults";
import { useOverlay, type Tool } from "./types";

let segs: Seg[] = [];
let dragging = false;
let closeHit = false;

function sync(hover: { x: number; y: number } | null = null, dragOut: { x: number; y: number } | null = null) {
  useOverlay.getState().set({ pen: segs.length ? { segs: [...segs], hover, dragOut } : null });
}

/** Commit the path being built (open unless closed). */
export function finishPen(closed = false) {
  if (segs.length >= 2) {
    const s = useUiStore.getState().settings;
    const style = closed ? defaultStyle(s.fill) : strokeStyle(s.stroke, s.lineWidth);
    useDocStore.getState().addNodes([newPath([{ closed, segs }], style, closed ? "Pen shape" : "Pen path")]);
  }
  segs = [];
  useOverlay.getState().set({ pen: null });
}

export function penInProgress(): boolean {
  return segs.length > 0;
}

/**
 * Undo while a pen path is being built removes its last anchor. Without this,
 * undo reached past the open path and removed the previous finished shape.
 * Returns false when there's no pen path, so the caller undoes as usual.
 */
export function penUndo(): boolean {
  if (!segs.length || dragging) return false;
  segs.pop();
  sync();
  return true;
}

export const penTool: Tool = {
  down(e) {
    dragging = true;
    const first = segs[0];
    closeHit = !!first && segs.length > 2 && Math.hypot(e.p.x - first.x, e.p.y - first.y) * e.k < 14;
    if (!closeHit) segs.push({ x: e.p.x, y: e.p.y, ix: 0, iy: 0, ox: 0, oy: 0 });
    sync();
  },
  move(e) {
    if (!dragging) return;
    const s = closeHit ? segs[0] : segs[segs.length - 1];
    const dx = e.p.x - s.x;
    const dy = e.p.y - s.y;
    if (Math.hypot(dx, dy) * e.k < 3) return;
    const updated = { ...s, ox: dx, oy: dy, ix: -dx, iy: -dy };
    if (closeHit) segs[0] = updated;
    else segs[segs.length - 1] = updated;
    sync(null, e.p);
  },
  up() {
    dragging = false;
    if (closeHit) finishPen(true);
    else sync();
  },
  hover(e) {
    if (segs.length) sync(e.p);
  },
  cancel() {
    finishPen(false);
  },
};

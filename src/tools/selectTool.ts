// Select tool: tap to select, drag to move, corner handles scale, the top knob
// turns (a ring's shape turns in place, the ring stays), ring handles move radial/scatter centers. Double-tap a monad
// instance to edit it, double-tap a path to edit its anchors.
import type { Doc, Pt } from "../model/types";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { transformNodes, turnNodes, updateInScope } from "../store/sceneOps";
import { scaleAbout, translate, apply, invert } from "../model/matrix";
import { findNode, parentMatrix, scopeChildren, walk, worldMatrix } from "../model/tree";
import { baseBounds, nodeBounds } from "../model/bounds";
import { transformBox, type Box } from "../model/pathGeom";
import { useOverlay, type Tool, type ToolEvent } from "./types";
import type { Modifier } from "../model/types";

type Drag =
  | { kind: "move"; start: Pt }
  | { kind: "scale"; anchor: Pt; start: Pt }
  | { kind: "rotate"; center: Pt; startAngle: number }
  | { kind: "modpoint"; nodeId: string; modId: string; field: "center" | "origin"; start: Pt; orig: Pt }
  | { kind: "marquee"; start: Pt }
  | null;

let drag: Drag = null;
let base: Doc | null = null;
let moved = false;
/** The selection a copy was dragged out of, to restore if the drag never happens. */
let copiedFrom: string[] | null = null;
/** A press made while the bar's Move or Copy is armed: if it turns out to be a tap, it selects as usual. */
let armedTap: ToolEvent | null = null;

// Move and Copy are armed for the layers that were selected at the time. Picking others (in the
// layers panel, by undo, by entering a monad) turns them off, so the next drag is no surprise.
// Dragging out a copy selects the copy itself; that is not a new pick.
useDocStore.subscribe((s, prev) => {
  if (copiedFrom || s.selection === prev.selection) return;
  if (s.selection.length === prev.selection.length && s.selection.every((id) => prev.selection.includes(id))) return;
  const { selAction, setSelAction } = useUiStore.getState();
  if (selAction === "move" || selAction === "copy") setSelAction(null);
});

/** Start moving the selection, or a copy of it that leaves the original where it is. */
function startMove(e: ToolEvent, copy: boolean) {
  const ds = useDocStore.getState();
  copiedFrom = copy ? ds.selection : null;
  if (copy) ds.duplicateSelection(0);
  drag = { kind: "move", start: e.p };
  ds.beginGesture();
  // The copy and its move are one undo step; a tap that never moves makes no copy at all.
  if (copy) ds.foldLastIntoGesture();
  base = useDocStore.getState().doc;
}

/** Scope-space bounds of the selection's sources (copy 0), for the frame. */
export function selectionFrame(doc: Doc, ids: string[], scope = useDocStore.getState().scope): Box | null {
  const nodes = scopeChildren(doc, scope);
  let out: Box | null = null;
  for (const id of ids) {
    const n = findNode(nodes, id);
    if (!n) continue;
    const b = baseBounds(doc, n);
    if (!b) continue;
    const wb = transformBox(parentMatrix(nodes, id), b);
    out = out ? union(out, wb) : wb;
  }
  return out;
}

function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

function corner(b: Box, which: string): Pt {
  const x = which.includes("w") ? b.x : which.includes("e") ? b.x + b.w : b.x + b.w / 2;
  const y = which.includes("n") ? b.y : which.includes("s") ? b.y + b.h : b.y + b.h / 2;
  return { x, y };
}

const opposite: Record<string, string> = { nw: "se", ne: "sw", sw: "ne", se: "nw" };

export const selectTool: Tool = {
  down(e) {
    const ds = useDocStore.getState();
    const ui = useUiStore.getState();
    moved = false;
    armedTap = null;
    const h = e.target.handle;
    // The bar beside the selection: dragged straight off its button, or armed for the next drag anywhere.
    const fromBar = h === "sel:move" || h === "sel:copy";
    const armed = !h && (ui.selAction === "move" || ui.selAction === "copy");
    if (ds.selection.length && (fromBar || armed)) {
      if (armed) armedTap = e;
      startMove(e, e.alt || (fromBar ? h === "sel:copy" : ui.selAction === "copy"));
      return;
    }
    if (h && ds.selection.length) {
      const frame = selectionFrame(ds.doc, ds.selection);
      if (h.startsWith("scale:") && frame) {
        drag = { kind: "scale", anchor: corner(frame, opposite[h.slice(6)]), start: e.p };
      } else if (h === "rotate" && frame) {
        const c = { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 };
        drag = { kind: "rotate", center: c, startAngle: Math.atan2(e.p.y - c.y, e.p.x - c.x) };
      } else if (h.startsWith("mod:")) {
        const [, nodeId, modId, field] = h.split(":");
        const nodes = scopeChildren(ds.doc, ds.scope);
        const n = findNode(nodes, nodeId);
        const mod = n?.modifiers.find((m) => m.id === modId) as Modifier | undefined;
        const orig = mod && ((mod as unknown as Record<string, Pt>)[field] as Pt);
        if (orig) drag = { kind: "modpoint", nodeId, modId, field: field as "center" | "origin", start: e.p, orig };
      }
      if (drag) {
        ds.beginGesture();
        base = ds.doc;
        return;
      }
    }

    const hit = e.target.topId;
    if (hit) {
      const n = findNode(scopeChildren(ds.doc, ds.scope), hit);
      if (n?.locked) {
        drag = { kind: "marquee", start: e.p };
        return;
      }
      if (e.taps >= 2) {
        drag = null;
        if (n?.type === "instance") {
          ds.enterMonad(n.monadId);
          ui.requestFit();
          ui.showToast(`Editing monad "${n.name}". Every copy updates.`);
        } else if (n?.type === "path") {
          ds.select([hit]);
          ui.setTool("direct");
        } else if (n?.type === "group" && e.target.leafId && e.target.leafId !== hit) {
          ds.select([e.target.leafId]);
        }
        return;
      }
      if (ui.multi || e.shift) {
        if (!ds.selection.includes(hit)) ds.select([...ds.selection, hit]);
        else if (!e.alt) {
          ds.select(ds.selection.filter((id) => id !== hit));
          drag = null;
          return;
        }
      } else if (!ds.selection.includes(hit)) ds.select([hit]);
      // Option, or the puck's Copy: drag a copy out, leaving the original where it is.
      startMove(e, e.alt);
      return;
    }
    drag = { kind: "marquee", start: e.p };
  },

  move(e) {
    if (!drag) return;
    const ds = useDocStore.getState();
    if (!moved) useOverlay.getState().set({ dragging: true });
    moved = true;
    switch (drag.kind) {
      case "move": {
        const m = translate(e.p.x - drag.start.x, e.p.y - drag.start.y);
        ds.preview(() => transformNodes(base!, ds.scope, ds.selection, m));
        break;
      }
      case "scale": {
        const a = drag.anchor;
        const d0 = Math.hypot(drag.start.x - a.x, drag.start.y - a.y) || 1;
        const d1 = Math.hypot(e.p.x - a.x, e.p.y - a.y);
        const s = Math.max(0.02, d1 / d0);
        ds.preview(() => transformNodes(base!, ds.scope, ds.selection, scaleAbout(s, s, a)));
        break;
      }
      case "rotate": {
        const c = drag.center;
        let deg = ((Math.atan2(e.p.y - c.y, e.p.x - c.x) - drag.startAngle) * 180) / Math.PI;
        if (e.shift) deg = Math.round(deg / 15) * 15;
        ds.preview(() => turnNodes(base!, ds.scope, ds.selection, deg, c));
        break;
      }
      case "modpoint": {
        const d = drag;
        const nodes = scopeChildren(base!, ds.scope);
        // Handle positions are drawn in scope space; modifier points live in parent space.
        const toParent = invert(parentMatrix(nodes, d.nodeId));
        const p0 = apply(toParent, d.start);
        const p1 = apply(toParent, e.p);
        const np = { x: d.orig.x + p1.x - p0.x, y: d.orig.y + p1.y - p0.y };
        ds.preview(() =>
          updateInScope(base!, ds.scope, d.nodeId, (n) => ({
            ...n,
            modifiers: n.modifiers.map((m) => (m.id === d.modId ? ({ ...m, [d.field]: np } as Modifier) : m)),
          }))
        );
        break;
      }
      case "marquee":
        useOverlay.getState().set({ marquee: { a: drag.start, b: e.p } });
        break;
    }
  },

  up(e) {
    const ds = useDocStore.getState();
    const ui = useUiStore.getState();
    useOverlay.getState().set({ dragging: false });
    if (armedTap && drag?.kind === "move" && Math.hypot(e.p.x - drag.start.x, e.p.y - drag.start.y) * e.k < 4) {
      const tap = armedTap;
      selectTool.cancel?.();
      ui.setSelAction(null);
      selectTool.down(tap);
      selectTool.up(e);
      return;
    }
    if (drag?.kind === "marquee") {
      const mq = useOverlay.getState().marquee;
      useOverlay.getState().set({ marquee: null });
      if (mq && moved) {
        const box = { x: Math.min(mq.a.x, mq.b.x), y: Math.min(mq.a.y, mq.b.y), w: Math.abs(mq.a.x - mq.b.x), h: Math.abs(mq.a.y - mq.b.y) };
        const nodes = scopeChildren(ds.doc, ds.scope);
        const hits: string[] = [];
        for (const n of nodes) {
          if (!n.visible || n.locked) continue;
          const b = nodeBounds(ds.doc, n, false);
          if (b && b.x >= box.x && b.y >= box.y && b.x + b.w <= box.x + box.w && b.y + b.h <= box.y + box.h) hits.push(n.id);
        }
        ds.select(ui.multi || e.shift ? [...new Set([...ds.selection, ...hits])] : hits);
      } else if (!moved && !ui.multi) ds.select([]);
    } else if (drag) {
      // A copy that was never really dragged anywhere would sit exactly on its original: drop it.
      const stray = !!copiedFrom && drag.kind === "move" && Math.hypot(e.p.x - drag.start.x, e.p.y - drag.start.y) * e.k < 4;
      if (moved && !stray) {
        ds.endGesture();
        // One copy per tap of Copy, so the next drag moves the new copy instead of making another.
        if (copiedFrom) {
          ui.spendAlt();
          if (ui.selAction === "copy") ui.setSelAction(null);
        }
      } else {
        ds.cancelGesture();
        if (copiedFrom) ds.select(copiedFrom);
      }
    }
    copiedFrom = null;
    armedTap = null;
    drag = null;
    base = null;
  },

  cancel() {
    if (drag && drag.kind !== "marquee") useDocStore.getState().cancelGesture();
    if (copiedFrom) useDocStore.getState().select(copiedFrom);
    useOverlay.getState().set({ marquee: null, dragging: false });
    copiedFrom = null;
    armedTap = null;
    drag = null;
    base = null;
  },
};

/** World-space points for modifier handles of selected nodes. */
export function modifierHandles(doc: Doc, ids: string[]): { key: string; p: Pt; kind: string; radius?: number }[] {
  const scope = useDocStore.getState().scope;
  const nodes = scopeChildren(doc, scope);
  const out: { key: string; p: Pt; kind: string; radius?: number }[] = [];
  for (const id of ids) {
    const n = findNode(nodes, id);
    if (!n) continue;
    const pm = parentMatrix(nodes, id);
    for (const m of n.modifiers) {
      if (!m.enabled) continue;
      if (m.kind === "radial" || m.kind === "scatter") out.push({ key: `mod:${id}:${m.id}:center`, p: apply(pm, m.center), kind: m.kind });
      if (m.kind === "mirror") out.push({ key: `mod:${id}:${m.id}:origin`, p: apply(pm, m.origin), kind: "mirror" });
    }
  }
  return out;
}

export { worldMatrix, walk };

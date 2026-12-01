// Direct selection: reshape paths by their anchors and handles.
//   drag an anchor or handle to reshape
//   double-tap an anchor to toggle smooth / corner
//   tap on a selected path's outline to add an anchor there
import type { Doc, PathNode, Pt, Seg } from "../model/types";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { updateInScope } from "../store/sceneOps";
import { apply, applyVec, invert } from "../model/matrix";
import { findNode, scopeChildren, worldMatrix } from "../model/tree";
import { isCorner, smoothAnchor } from "../model/pathGeom";
import { insertAnchor, nearestOnPaths } from "../geometry/paperOps";
import type { Tool, ToolEvent } from "./types";

type Drag = { part: "anchor" | "hin" | "hout"; nodeId: string; sub: number; index: number; start: Pt; orig: Seg } | null;

let drag: Drag = null;
let base: Doc | null = null;
let moved = false;

function pathNode(doc: Doc, id: string): PathNode | null {
  const n = findNode(scopeChildren(doc, useDocStore.getState().scope), id);
  return n?.type === "path" ? n : null;
}

function setSeg(doc: Doc, nodeId: string, sub: number, index: number, seg: Seg): Doc {
  return updateInScope(doc, useDocStore.getState().scope, nodeId, (n) =>
    n.type !== "path"
      ? n
      : { ...n, paths: n.paths.map((sp, si) => (si !== sub ? sp : { ...sp, segs: sp.segs.map((s, i) => (i === index ? seg : s)) })) }
  );
}

export function toggleSmooth(nodeId: string, sub: number, index: number) {
  const ds = useDocStore.getState();
  const n = pathNode(ds.doc, nodeId);
  if (!n) return;
  const sp = n.paths[sub];
  const s = sp.segs[index];
  let next: Seg;
  if (isCorner(s)) {
    const prev = sp.segs[index - 1] ?? (sp.closed ? sp.segs[sp.segs.length - 1] : null);
    const nxt = sp.segs[index + 1] ?? (sp.closed ? sp.segs[0] : null);
    next = smoothAnchor(prev, s, nxt);
  } else next = { ...s, ix: 0, iy: 0, ox: 0, oy: 0 };
  ds.commit((d) => setSeg(d, nodeId, sub, index, next));
}

export function deleteAnchor() {
  const ui = useUiStore.getState();
  const a = ui.anchor;
  if (!a) return;
  const ds = useDocStore.getState();
  ds.commit((d) =>
    updateInScope(d, ds.scope, a.nodeId, (n) => {
      if (n.type !== "path") return n;
      const paths = n.paths
        .map((sp, si) => (si !== a.sub ? sp : { ...sp, segs: sp.segs.filter((_, i) => i !== a.index) }))
        .filter((sp) => sp.segs.length >= 2);
      return { ...n, paths };
    })
  );
  ui.setAnchor(null);
}

export const directTool: Tool = {
  down(e: ToolEvent) {
    const ds = useDocStore.getState();
    const ui = useUiStore.getState();
    moved = false;
    const h = e.target.handle;
    if (h && /^(anchor|hin|hout):/.test(h)) {
      const [part, nodeId, sub, index] = h.split(":");
      const n = pathNode(ds.doc, nodeId);
      if (!n) return;
      const si = Number(sub);
      const ii = Number(index);
      ui.setAnchor({ nodeId, sub: si, index: ii });
      if (part === "anchor" && e.taps >= 2) {
        toggleSmooth(nodeId, si, ii);
        return;
      }
      drag = { part: part as "anchor" | "hin" | "hout", nodeId, sub: si, index: ii, start: e.p, orig: n.paths[si].segs[ii] };
      ds.beginGesture();
      base = ds.doc;
      return;
    }
    const leaf = e.target.leafId;
    const leafNode = leaf ? pathNode(ds.doc, leaf) : null;
    if (leafNode && ds.selection.includes(leafNode.id)) {
      // Tap on the outline of a selected path: add an anchor.
      const local = apply(invert(worldMatrix(scopeChildren(ds.doc, ds.scope), leafNode.id)), e.p);
      const hit = nearestOnPaths(leafNode.paths, local);
      if (hit && hit.distance * e.k < 16) {
        const paths = insertAnchor(leafNode.paths, hit);
        ds.commit((d) => updateInScope(d, ds.scope, leafNode.id, (n) => (n.type === "path" ? { ...n, paths } : n)));
        ui.setAnchor({ nodeId: leafNode.id, sub: hit.subpath, index: hit.index + 1 });
      }
      return;
    }
    if (leafNode) {
      ds.select([leafNode.id]);
      ui.setAnchor(null);
      return;
    }
    if (e.target.topId) {
      ds.select([e.target.topId]);
      return;
    }
    ds.select([]);
    ui.setAnchor(null);
  },

  move(e) {
    if (!drag) return;
    moved = true;
    const ds = useDocStore.getState();
    const d = drag;
    const toLocal = invert(worldMatrix(scopeChildren(base!, ds.scope), d.nodeId));
    const delta = applyVec(toLocal, { x: e.p.x - d.start.x, y: e.p.y - d.start.y });
    const o = d.orig;
    let seg: Seg;
    if (d.part === "anchor") seg = { ...o, x: o.x + delta.x, y: o.y + delta.y };
    else {
      const key = d.part === "hin" ? ["ix", "iy"] : ["ox", "oy"];
      const other = d.part === "hin" ? ["ox", "oy"] : ["ix", "iy"];
      const hx = (o as unknown as Record<string, number>)[key[0]] + delta.x;
      const hy = (o as unknown as Record<string, number>)[key[1]] + delta.y;
      seg = { ...o, [key[0]]: hx, [key[1]]: hy };
      // Smooth anchors keep their handles in line (alt breaks them apart).
      const ox = (o as unknown as Record<string, number>)[other[0]];
      const oy = (o as unknown as Record<string, number>)[other[1]];
      const otherLen = Math.hypot(ox, oy);
      if (!e.alt && otherLen > 0) {
        const len = Math.hypot(hx, hy) || 1;
        seg = { ...seg, [other[0]]: (-hx / len) * otherLen, [other[1]]: (-hy / len) * otherLen };
      }
    }
    ds.preview(() => setSeg(base!, d.nodeId, d.sub, d.index, seg));
  },

  up() {
    const ds = useDocStore.getState();
    if (drag) {
      if (moved) ds.endGesture();
      else ds.cancelGesture();
    }
    drag = null;
    base = null;
  },

  cancel() {
    if (drag) useDocStore.getState().cancelGesture();
    drag = null;
  },
};

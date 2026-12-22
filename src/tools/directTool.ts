// Direct selection: reshape paths by their anchors and handles.
//   drag an anchor or handle to reshape
//   double-tap an anchor to toggle smooth / corner
//   tap on a selected path's outline to add an anchor there
//   with the puck held (or Shift / Multi on): taps add or remove points and paths
//   drag on empty canvas to box-select points; dragging any selected point moves them all
import type { Doc, PathNode, Pt, Seg } from "../model/types";
import { useDocStore } from "../store/docStore";
import { isAdding, sameAnchor, useUiStore, type AnchorRef } from "../store/uiStore";
import { updateInScope } from "../store/sceneOps";
import { apply, applyVec, invert } from "../model/matrix";
import { removeNodes, findNode, scopeChildren, walk, worldMatrix } from "../model/tree";
import { isCorner, smoothAnchor } from "../model/pathGeom";
import { insertAnchor, nearestOnPaths } from "../geometry/paperOps";
import { useOverlay, type Tool, type ToolEvent } from "./types";

type Drag =
  | { kind: "handle"; part: "hin" | "hout"; nodeId: string; sub: number; index: number; start: Pt; orig: Seg }
  | { kind: "anchors"; start: Pt; refs: AnchorRef[] }
  | { kind: "marquee"; start: Pt; add: boolean }
  | null;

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

/** Move every referenced anchor by a scope-space delta (each in its own path's local space). */
function moveAnchors(doc: Doc, refs: AnchorRef[], d: Pt): Doc {
  const scope = useDocStore.getState().scope;
  const byNode = new Map<string, AnchorRef[]>();
  for (const r of refs) byNode.set(r.nodeId, [...(byNode.get(r.nodeId) ?? []), r]);
  let out = doc;
  for (const [nodeId, list] of byNode) {
    const toLocal = invert(worldMatrix(scopeChildren(doc, scope), nodeId));
    const ld = applyVec(toLocal, d);
    out = updateInScope(out, scope, nodeId, (n) =>
      n.type !== "path"
        ? n
        : {
            ...n,
            paths: n.paths.map((sp, si) => ({
              ...sp,
              segs: sp.segs.map((s, i) => (list.some((r) => r.sub === si && r.index === i) ? { ...s, x: s.x + ld.x, y: s.y + ld.y } : s)),
            })),
          }
    );
  }
  return out;
}

/** Selected points that still exist in the document. */
function liveAnchors(doc: Doc): AnchorRef[] {
  return useUiStore.getState().anchors.filter((a) => {
    const n = pathNode(doc, a.nodeId);
    return !!n?.paths[a.sub]?.segs[a.index];
  });
}

export function nudgeAnchors(dx: number, dy: number) {
  const ds = useDocStore.getState();
  const refs = liveAnchors(ds.doc);
  if (refs.length) ds.commit((d) => moveAnchors(d, refs, { x: dx, y: dy }), "nudge-points");
}

function smoothOrCorner(doc: Doc, a: AnchorRef, toCorner: boolean): Doc {
  const n = pathNode(doc, a.nodeId);
  const sp = n?.paths[a.sub];
  const s = sp?.segs[a.index];
  if (!sp || !s) return doc;
  let next: Seg;
  if (!toCorner) {
    const prev = sp.segs[a.index - 1] ?? (sp.closed ? sp.segs[sp.segs.length - 1] : null);
    const nxt = sp.segs[a.index + 1] ?? (sp.closed ? sp.segs[0] : null);
    next = smoothAnchor(prev, s, nxt);
  } else next = { ...s, ix: 0, iy: 0, ox: 0, oy: 0 };
  return setSeg(doc, a.nodeId, a.sub, a.index, next);
}

/** Flip one point between smooth and corner. */
export function toggleSmooth(nodeId: string, sub: number, index: number) {
  const ds = useDocStore.getState();
  const s = pathNode(ds.doc, nodeId)?.paths[sub]?.segs[index];
  if (!s) return;
  ds.commit((d) => smoothOrCorner(d, { nodeId, sub, index }, !isCorner(s)));
}

/** Flip every selected point, following the primary point's current state. */
export function toggleSmoothSelected() {
  const ds = useDocStore.getState();
  const ui = useUiStore.getState();
  const refs = liveAnchors(ds.doc);
  const lead = ui.anchor ?? refs[0];
  const s = lead && pathNode(ds.doc, lead.nodeId)?.paths[lead.sub]?.segs[lead.index];
  if (!s) return;
  const toCorner = !isCorner(s);
  ds.commit((d) => refs.reduce((acc, a) => smoothOrCorner(acc, a, toCorner), d));
}

/** Delete every selected point. */
export function deleteAnchor() {
  const ui = useUiStore.getState();
  const ds = useDocStore.getState();
  const refs = liveAnchors(ds.doc);
  if (!refs.length) return;
  const nodes = new Set(refs.map((r) => r.nodeId));
  ds.commit((d) => {
    let out = d;
    const emptyIds = new Set<string>();
    for (const nodeId of nodes) {
      out = updateInScope(out, ds.scope, nodeId, (n) => {
        if (n.type !== "path") return n;
        const paths = n.paths
          .map((sp, si) => ({ ...sp, segs: sp.segs.filter((_, i) => !refs.some((r) => r.nodeId === nodeId && r.sub === si && r.index === i)) }))
          .filter((sp) => sp.segs.length >= 2);
        if (!paths.length) emptyIds.add(nodeId);
        return { ...n, paths };
      });
    }
    if (emptyIds.size) {
      const cleaned = removeNodes(scopeChildren(out, ds.scope), emptyIds);
      out = ds.scope.kind === "doc"
        ? { ...out, children: cleaned }
        : { ...out, monads: out.monads.map((m) => (ds.scope.kind === "monad" && m.id === ds.scope.monadId ? { ...m, children: cleaned } : m)) };
    }
    return out;
  });
  ui.setAnchors([]);
  ds.select(ds.selection.filter((id) => !!pathNode(useDocStore.getState().doc, id) || !nodes.has(id)));
}

/** Every visible, unlocked path in the current scope (groups included). */
function allPaths(doc: Doc): PathNode[] {
  const out: PathNode[] = [];
  const hidden = new Set<string>();
  walk(scopeChildren(doc, useDocStore.getState().scope), (n, parent) => {
    if (!n.visible || n.locked || (parent && hidden.has(parent.id))) {
      hidden.add(n.id);
      return;
    }
    if (n.type === "path") out.push(n);
  });
  return out;
}

export const directTool: Tool = {
  down(e: ToolEvent) {
    const ds = useDocStore.getState();
    const ui = useUiStore.getState();
    const adding = isAdding(e.shift);
    moved = false;
    drag = null;
    const h = e.target.handle;
    if (h && /^(anchor|hin|hout):/.test(h)) {
      const [part, nodeId, sub, index] = h.split(":");
      const n = pathNode(ds.doc, nodeId);
      if (!n) return;
      const ref: AnchorRef = { nodeId, sub: Number(sub), index: Number(index) };
      if (part !== "anchor") {
        drag = { kind: "handle", part: part as "hin" | "hout", nodeId, sub: ref.sub, index: ref.index, start: e.p, orig: n.paths[ref.sub].segs[ref.index] };
      } else {
        const inSet = ui.anchors.some((a) => sameAnchor(a, ref));
        if (adding) {
          if (inSet) {
            // Tap again with the modifier: drop it from the set.
            ui.setAnchors(ui.anchors.filter((a) => !sameAnchor(a, ref)));
            return;
          }
          ui.setAnchors([...ui.anchors, ref], ref);
        } else if (!inSet) ui.setAnchor(ref);
        else ui.setAnchors(ui.anchors, ref);
        if (e.taps >= 2 && !adding) {
          toggleSmooth(nodeId, ref.sub, ref.index);
          return;
        }
        drag = { kind: "anchors", start: e.p, refs: useUiStore.getState().anchors };
      }
      ds.beginGesture();
      base = ds.doc;
      return;
    }
    const leaf = e.target.leafId;
    const leafNode = leaf ? pathNode(ds.doc, leaf) : null;
    if (leafNode && ds.selection.includes(leafNode.id) && !adding) {
      // Tap on the outline of a selected path: add an anchor.
      const m = worldMatrix(scopeChildren(ds.doc, ds.scope), leafNode.id);
      const local = apply(invert(m), e.p);
      const hit = nearestOnPaths(leafNode.paths, local);
      // Convert the hit back to scope space so hit tolerance stays 16 screen pixels even on scaled nodes.
      if (hit && Math.hypot(apply(m, hit.point).x - e.p.x, apply(m, hit.point).y - e.p.y) * e.k < 16) {
        const paths = insertAnchor(leafNode.paths, hit);
        ds.commit((d) => updateInScope(d, ds.scope, leafNode.id, (n) => (n.type === "path" ? { ...n, paths } : n)));
        ui.setAnchor({ nodeId: leafNode.id, sub: hit.subpath, index: hit.index + 1 });
      }
      return;
    }
    const id = leafNode?.id ?? e.target.topId;
    if (id) {
      if (adding) {
        // Add or remove the path so its points show alongside the others.
        if (ds.selection.includes(id)) {
          ds.select(ds.selection.filter((x) => x !== id));
          ui.setAnchors(ui.anchors.filter((a) => a.nodeId !== id));
        } else ds.select([...ds.selection, id]);
      } else {
        ds.select([id]);
        ui.setAnchors([]);
      }
      return;
    }
    drag = { kind: "marquee", start: e.p, add: adding };
  },

  move(e) {
    if (!drag) return;
    moved = true;
    const ds = useDocStore.getState();
    const d = drag;
    if (d.kind === "marquee") {
      useOverlay.getState().set({ marquee: { a: d.start, b: e.p } });
      return;
    }
    const delta = { x: e.p.x - d.start.x, y: e.p.y - d.start.y };
    if (d.kind === "anchors") {
      ds.preview(() => moveAnchors(base!, d.refs, delta));
      return;
    }
    const toLocal = invert(worldMatrix(scopeChildren(base!, ds.scope), d.nodeId));
    const ld = applyVec(toLocal, delta);
    const o = d.orig as unknown as Record<string, number>;
    const key = d.part === "hin" ? ["ix", "iy"] : ["ox", "oy"];
    const other = d.part === "hin" ? ["ox", "oy"] : ["ix", "iy"];
    const hx = o[key[0]] + ld.x;
    const hy = o[key[1]] + ld.y;
    let seg: Seg = { ...d.orig, [key[0]]: hx, [key[1]]: hy };
    // Smooth anchors keep their handles in line (alt breaks them apart).
    const otherLen = Math.hypot(o[other[0]], o[other[1]]);
    if (!e.alt && otherLen > 0) {
      const len = Math.hypot(hx, hy) || 1;
      seg = { ...seg, [other[0]]: (-hx / len) * otherLen, [other[1]]: (-hy / len) * otherLen };
    }
    ds.preview(() => setSeg(base!, d.nodeId, d.sub, d.index, seg));
  },

  up(e) {
    const ds = useDocStore.getState();
    const ui = useUiStore.getState();
    if (drag?.kind === "marquee") {
      const mq = useOverlay.getState().marquee;
      useOverlay.getState().set({ marquee: null });
      if (mq && moved) {
        const x0 = Math.min(mq.a.x, mq.b.x);
        const x1 = Math.max(mq.a.x, mq.b.x);
        const y0 = Math.min(mq.a.y, mq.b.y);
        const y1 = Math.max(mq.a.y, mq.b.y);
        const nodes = scopeChildren(ds.doc, ds.scope);
        // Points of the selected paths first; if none fall in the box, any path's.
        const pick = (paths: PathNode[]) => {
          const hits: AnchorRef[] = [];
          for (const n of paths) {
            const m = worldMatrix(nodes, n.id);
            n.paths.forEach((sp, si) =>
              sp.segs.forEach((s, i) => {
                const p = apply(m, s);
                if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) hits.push({ nodeId: n.id, sub: si, index: i });
              })
            );
          }
          return hits;
        };
        const every = allPaths(ds.doc);
        let hits = pick(every.filter((n) => ds.selection.includes(n.id)));
        if (!hits.length) hits = pick(every);
        const prev = drag.add ? ui.anchors : [];
        const merged = [...prev, ...hits.filter((h) => !prev.some((a) => sameAnchor(a, h)))];
        ui.setAnchors(merged);
        const ids = [...new Set(merged.map((a) => a.nodeId))];
        ds.select([...new Set([...ds.selection, ...ids])]);
      } else if (!moved && !drag.add) {
        ds.select([]);
        ui.setAnchors([]);
      }
    } else if (drag) {
      if (moved) {
        ds.endGesture();
        if (e.alt && drag.kind !== "anchors") ui.spendAlt();
      } else ds.cancelGesture();
    }
    drag = null;
    base = null;
  },

  cancel() {
    if (drag && drag.kind !== "marquee") useDocStore.getState().cancelGesture();
    useOverlay.getState().set({ marquee: null });
    drag = null;
    base = null;
  },
};

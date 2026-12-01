// Geometric bounds of nodes, computed from the model (no DOM). Used for pivots,
// selection frames, fit-to-view and export. Results are cached per node object;
// the document is immutable, so a cached entry can never go stale.
import type { Doc, SceneNode } from "./types";
import { type Box, pathsBounds, transformBox, unionBox } from "./pathGeom";
import { expandCopies } from "./modifiers";
import { findMonad } from "./tree";

const localCache = new WeakMap<SceneNode, Box | null>();
const fullCache = new WeakMap<SceneNode, Box | null>();

/** Bounds of a node's content in its own local space (before its transform, without its modifiers). */
export function localBounds(doc: Doc, n: SceneNode): Box | null {
  if (localCache.has(n)) return localCache.get(n)!;
  let b: Box | null = null;
  switch (n.type) {
    case "path": {
      b = pathsBounds(n.paths);
      if (b && n.style.stroke.kind !== "none") {
        const h = n.style.strokeWidth / 2;
        b = { x: b.x - h, y: b.y - h, w: b.w + 2 * h, h: b.h + 2 * h };
      }
      break;
    }
    case "group":
      for (const c of n.children) if (c.visible) b = unionBox(b, nodeBounds(doc, c, true));
      break;
    case "instance": {
      const m = findMonad(doc, n.monadId);
      if (m) for (const c of m.children) if (c.visible) b = unionBox(b, nodeBounds(doc, c, true));
      break;
    }
    case "raw":
      b = { x: n.box.x, y: n.box.y, w: n.box.w, h: n.box.h };
      break;
  }
  if (b && n.clip) {
    const cb = pathsBounds(n.clip);
    if (cb) {
      const x = Math.max(b.x, cb.x);
      const y = Math.max(b.y, cb.y);
      const x2 = Math.min(b.x + b.w, cb.x + cb.w);
      const y2 = Math.min(b.y + b.h, cb.y + cb.h);
      b = x2 > x && y2 > y ? { x, y, w: x2 - x, h: y2 - y } : b;
    }
  }
  localCache.set(n, b);
  return b;
}

/** Bounds of the source (copy 0) in parent space: transform applied, modifiers ignored. */
export function baseBounds(doc: Doc, n: SceneNode): Box | null {
  const lb = localBounds(doc, n);
  return lb ? transformBox(n.transform, lb) : null;
}

/** Parent-space bounds of a node, optionally including every modifier copy. */
export function nodeBounds(doc: Doc, n: SceneNode, withModifiers: boolean): Box | null {
  if (!withModifiers || !n.modifiers.some((m) => m.enabled)) return baseBounds(doc, n);
  if (fullCache.has(n)) return fullCache.get(n)!;
  const base = baseBounds(doc, n);
  let out: Box | null = null;
  if (base) {
    const lb = localBounds(doc, n)!;
    for (const c of expandCopies(n.modifiers, base)) {
      out = unionBox(out, transformBox(c.m, transformBox(n.transform, lb)));
    }
  }
  fullCache.set(n, out);
  return out;
}

export function listBounds(doc: Doc, nodes: SceneNode[]): Box | null {
  let b: Box | null = null;
  for (const n of nodes) if (n.visible) b = unionBox(b, nodeBounds(doc, n, true));
  return b;
}

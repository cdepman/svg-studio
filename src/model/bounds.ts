// Geometric bounds of nodes, computed from the model (no DOM). Used for pivots,
// selection frames, fit-to-view and export. Results are cached per node object;
// the document is immutable, so a cached entry can never go stale.
import type { Doc, Monad, SceneNode } from "./types";
import { type Box, pathsBounds, transformBox, unionBox } from "./pathGeom";
import { expandCopies } from "./modifiers";
import { findMonad } from "./tree";

// Leaf nodes (path, raw) never depend on `doc.monads`, so their cache survives monad edits.
const leafCache = new WeakMap<SceneNode, Box | null>();
// Groups, instances, and modifier bounds may depend on `doc.monads`, so scope by array identity.
const localByMonads = new WeakMap<Monad[], WeakMap<SceneNode, Box | null>>();
const fullByMonads = new WeakMap<Monad[], WeakMap<SceneNode, Box | null>>();

function cacheFor(map: WeakMap<Monad[], WeakMap<SceneNode, Box | null>>, monads: Monad[]): WeakMap<SceneNode, Box | null> {
  let inner = map.get(monads);
  if (!inner) {
    inner = new WeakMap();
    map.set(monads, inner);
  }
  return inner;
}

/** Bounds of a node's content in its own local space (before its transform, without its modifiers). */
export function localBounds(doc: Doc, n: SceneNode): Box | null {
  const isLeaf = n.type === "path" || n.type === "raw";
  const cache = isLeaf ? leafCache : cacheFor(localByMonads, doc.monads);
  if (cache.has(n)) return cache.get(n)!;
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
  cache.set(n, b);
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
  const fullCache = cacheFor(fullByMonads, doc.monads);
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

/** Scale for newly placed artwork: its own size, unless that would swamp the artboard or be a speck on it. */
export function placeScale(box: Box | null, doc: Pick<Doc, "width" | "height">): number {
  const size = box ? Math.max(box.w, box.h) : 0;
  if (!size) return 1;
  const board = Math.min(doc.width, doc.height);
  if (size > board * 0.6) return (board * 0.4) / size;
  if (size < board * 0.05) return (board * 0.15) / size;
  return 1;
}

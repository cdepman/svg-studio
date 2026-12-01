// paper.js as a headless geometry kernel: parsing SVG path data, boolean
// operations, curve fitting for pencil strokes, and hit-testing on curves.
// Nothing here touches the screen; the app renders its own SVG.
import paper from "paper/dist/paper-core";
import type { Mat, Pt, Seg, Subpath } from "../model/types";
import { parseSimpleD, pathsToD } from "../model/pathGeom";

let ready = false;
function scope(): typeof paper {
  if (!ready) {
    // Geometry only: the project's view canvas is never drawn to. In test DOMs
    // without layout, view creation throws after the project exists, which is fine.
    try {
      paper.setup(document.createElement("canvas"));
    } catch {
      /* project is usable without a working view */
    }
    paper.settings.insertItems = false;
    ready = true;
  }
  return paper;
}

function toPaperPath(sp: Subpath): paper.Path {
  const p = scope();
  const path = new p.Path({
    segments: sp.segs.map((s) => new p.Segment(new p.Point(s.x, s.y), new p.Point(s.ix, s.iy), new p.Point(s.ox, s.oy))),
    closed: sp.closed,
    insert: false,
  });
  return path;
}

export function toPaperItem(paths: Subpath[], fillRule: "nonzero" | "evenodd" = "nonzero", m?: Mat): paper.PathItem {
  const p = scope();
  const item: paper.PathItem =
    paths.length === 1 ? toPaperPath(paths[0]) : new p.CompoundPath({ children: paths.map(toPaperPath), insert: false });
  item.fillRule = fillRule;
  if (m) item.transform(new p.Matrix(m[0], m[1], m[2], m[3], m[4], m[5]));
  return item;
}

function fromPaperPath(path: paper.Path): Subpath {
  return {
    closed: path.closed,
    segs: path.segments.map(
      (s): Seg => ({
        x: s.point.x,
        y: s.point.y,
        ix: s.handleIn.x,
        iy: s.handleIn.y,
        ox: s.handleOut.x,
        oy: s.handleOut.y,
      })
    ),
  };
}

export function fromPaperItem(item: paper.Item | null): Subpath[] {
  if (!item) return [];
  if (item instanceof paper.Path) return item.segments.length ? [fromPaperPath(item)] : [];
  if (item instanceof paper.CompoundPath) return (item.children as paper.Path[]).filter((c) => c.segments.length).map(fromPaperPath);
  if (item.children) return item.children.flatMap((c) => fromPaperItem(c));
  return [];
}

/** Parse SVG path data (any commands, arcs included) into subpaths. */
export function parsePathData(d: string): Subpath[] {
  const fast = parseSimpleD(d);
  if (fast) return fast;
  const p = scope();
  try {
    const item = new p.CompoundPath({ pathData: d, insert: false });
    return fromPaperItem(item);
  } catch {
    return [];
  }
}

export type BooleanOp = "unite" | "subtract" | "intersect" | "exclude" | "divide";

export interface BoolInput {
  paths: Subpath[];
  fillRule: "nonzero" | "evenodd";
  /** Matrix to bring the shape into a shared space. */
  m: Mat;
}

/**
 * Boolean ops in Illustrator's sense. Inputs are in paint order (back first).
 * unite/intersect/exclude fold left to right; subtract removes every later
 * shape from the first ("minus front"); divide returns every piece separately.
 */
export function booleanOp(op: BooleanOp, inputs: BoolInput[]): Subpath[][] {
  if (inputs.length < 2) return inputs.map((i) => i.paths);
  const items = inputs.map((i) => toPaperItem(i.paths, i.fillRule, i.m));
  if (op === "divide") {
    let pieces: paper.PathItem[] = [items[0]];
    for (const next of items.slice(1)) {
      const out: paper.PathItem[] = [];
      let rest: paper.PathItem = next;
      for (const piece of pieces) {
        out.push(piece.subtract(next, { insert: false }));
        out.push(piece.intersect(next, { insert: false }));
        rest = rest.subtract(piece, { insert: false });
      }
      out.push(rest);
      pieces = out;
    }
    return pieces.map((pc) => fromPaperItem(pc)).filter((s) => s.length);
  }
  let acc = items[0];
  for (const next of items.slice(1)) {
    acc =
      op === "unite"
        ? acc.unite(next, { insert: false })
        : op === "subtract"
          ? acc.subtract(next, { insert: false })
          : op === "intersect"
            ? acc.intersect(next, { insert: false })
            : acc.exclude(next, { insert: false });
  }
  return [fromPaperItem(acc)];
}

/** Fit smooth Bezier curves through freehand points. Tolerance in world units. */
export function fitCurve(points: Pt[], closed: boolean, tolerance = 2.5): Subpath {
  const p = scope();
  const path = new p.Path({ segments: points.map((q) => new p.Point(q.x, q.y)), insert: false });
  if (closed) path.closed = true;
  path.simplify(tolerance);
  return fromPaperPath(path);
}

/** Simplify an existing outline (e.g. a pressure-brush polygon) into fewer curves. */
export function simplifyPaths(paths: Subpath[], tolerance = 1.5): Subpath[] {
  return paths.map((sp) => {
    const path = toPaperPath(sp);
    path.simplify(tolerance);
    return fromPaperPath(path);
  });
}

/** Clean up self-overlaps of a filled outline (pressure ribbons cross themselves). */
export function resolveOverlaps(paths: Subpath[]): Subpath[] {
  const item = toPaperItem(paths);
  return fromPaperItem(item.unite(item.clone({ insert: false }) as paper.PathItem, { insert: false }));
}

export interface CurveHit {
  subpath: number;
  /** Index of the curve's first segment; the new anchor goes after it. */
  index: number;
  /** Curve-time 0..1 on that curve. */
  time: number;
  point: Pt;
  distance: number;
}

/** Nearest point on any curve of the paths (local coords). */
export function nearestOnPaths(paths: Subpath[], pt: Pt): CurveHit | null {
  const p = scope();
  let best: CurveHit | null = null;
  paths.forEach((sp, si) => {
    if (sp.segs.length < 2) return;
    const path = toPaperPath(sp);
    const loc = path.getNearestLocation(new p.Point(pt.x, pt.y));
    if (!loc || !loc.curve) return;
    const dist = loc.point.getDistance(new p.Point(pt.x, pt.y));
    if (!best || dist < best.distance) {
      best = { subpath: si, index: loc.curve.index, time: loc.time, point: { x: loc.point.x, y: loc.point.y }, distance: dist };
    }
  });
  return best;
}

/** Insert an anchor on a curve without changing its shape. */
export function insertAnchor(paths: Subpath[], hit: CurveHit): Subpath[] {
  return paths.map((sp, si) => {
    if (si !== hit.subpath) return sp;
    const path = toPaperPath(sp);
    const curve = path.curves[hit.index];
    if (!curve) return sp;
    curve.divideAtTime(hit.time);
    return fromPaperPath(path);
  });
}

/** Area-ish test used by the boolean tests and hit testing. */
export function containsPoint(paths: Subpath[], fillRule: "nonzero" | "evenodd", pt: Pt): boolean {
  const p = scope();
  return toPaperItem(paths, fillRule).contains(new p.Point(pt.x, pt.y));
}

export function pathArea(paths: Subpath[]): number {
  const item = toPaperItem(paths);
  return Math.abs((item as paper.Path).area ?? 0);
}

export { pathsToD };

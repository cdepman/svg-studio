// Pure Bezier path helpers over the Seg/Subpath model: SVG serialization,
// transforms and exact bounds. Parsing arbitrary SVG `d` strings and boolean
// operations live in geometry/paperOps.ts, which uses paper.js.
import type { Mat, Pt, Seg, Subpath } from "./types";
import { apply, applyVec } from "./matrix";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function n(v: number): string {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
}

export function seg(x: number, y: number, ix = 0, iy = 0, ox = 0, oy = 0): Seg {
  return { x, y, ix, iy, ox, oy };
}

function isLine(a: Seg, b: Seg): boolean {
  return a.ox === 0 && a.oy === 0 && b.ix === 0 && b.iy === 0;
}

function curveTo(a: Seg, b: Seg): string {
  if (isLine(a, b)) return `L${n(b.x)} ${n(b.y)}`;
  return `C${n(a.x + a.ox)} ${n(a.y + a.oy)} ${n(b.x + b.ix)} ${n(b.y + b.iy)} ${n(b.x)} ${n(b.y)}`;
}

export function subpathToD(sp: Subpath): string {
  const s = sp.segs;
  if (s.length === 0) return "";
  let d = `M${n(s[0].x)} ${n(s[0].y)}`;
  for (let i = 1; i < s.length; i++) d += curveTo(s[i - 1], s[i]);
  if (sp.closed && s.length > 1) {
    const last = s[s.length - 1];
    if (!isLine(last, s[0])) d += curveTo(last, s[0]);
    d += "Z";
  }
  return d;
}

const dCache = new WeakMap<Subpath[], string>();

/** SVG path data for a list of subpaths. Memoized by array identity, which is
 *  stable because the document is immutable. */
export function pathsToD(paths: Subpath[]): string {
  let d = dCache.get(paths);
  if (d === undefined) {
    d = paths.map(subpathToD).join("");
    dCache.set(paths, d);
  }
  return d;
}

export function transformSeg(m: Mat, s: Seg): Seg {
  const p = apply(m, s);
  const i = applyVec(m, { x: s.ix, y: s.iy });
  const o = applyVec(m, { x: s.ox, y: s.oy });
  return { x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y };
}

export function transformPaths(m: Mat, paths: Subpath[]): Subpath[] {
  return paths.map((sp) => ({ closed: sp.closed, segs: sp.segs.map((s) => transformSeg(m, s)) }));
}

// --- Exact bounds: endpoints plus the extrema of each cubic.

function cubicExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
  // Derivative of the cubic Bezier is a quadratic: a t^2 + b t + c.
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const ts: number[] = [];
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) ts.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      ts.push((-b + sq) / (2 * a), (-b - sq) / (2 * a));
    }
  }
  return ts
    .filter((t) => t > 0 && t < 1)
    .map((t) => {
      const mt = 1 - t;
      return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
    });
}

function curveBounds(a: Seg, b: Seg, xs: number[], ys: number[]) {
  xs.push(b.x);
  ys.push(b.y);
  if (isLine(a, b)) return;
  xs.push(...cubicExtrema(a.x, a.x + a.ox, b.x + b.ix, b.x));
  ys.push(...cubicExtrema(a.y, a.y + a.oy, b.y + b.iy, b.y));
}

export function pathsBounds(paths: Subpath[]): Box | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const sp of paths) {
    const s = sp.segs;
    if (!s.length) continue;
    xs.push(s[0].x);
    ys.push(s[0].y);
    for (let i = 1; i < s.length; i++) curveBounds(s[i - 1], s[i], xs, ys);
    if (sp.closed && s.length > 1) curveBounds(s[s.length - 1], s[0], xs, ys);
  }
  if (!xs.length) return null;
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function unionBox(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function boxCenter(b: Box): Pt {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

/** Bounds of a box after a transform (axis-aligned box around the 4 corners). */
export function transformBox(m: Mat, b: Box): Box {
  const pts = [
    apply(m, { x: b.x, y: b.y }),
    apply(m, { x: b.x + b.w, y: b.y }),
    apply(m, { x: b.x, y: b.y + b.h }),
    apply(m, { x: b.x + b.w, y: b.y + b.h }),
  ];
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// --- Shape builders (used by the shape tools and the SVG importer).

const K = 0.5522847498; // circle-to-Bezier handle ratio

export function ellipsePath(cx: number, cy: number, rx: number, ry: number): Subpath {
  return {
    closed: true,
    segs: [
      seg(cx + rx, cy, 0, -ry * K, 0, ry * K),
      seg(cx, cy + ry, rx * K, 0, -rx * K, 0),
      seg(cx - rx, cy, 0, ry * K, 0, -ry * K),
      seg(cx, cy - ry, -rx * K, 0, rx * K, 0),
    ],
  };
}

export function rectPath(x: number, y: number, w: number, h: number): Subpath {
  return { closed: true, segs: [seg(x, y), seg(x + w, y), seg(x + w, y + h), seg(x, y + h)] };
}

export function polygonPath(pts: Pt[], closed = true): Subpath {
  return { closed, segs: pts.map((p) => seg(p.x, p.y)) };
}

/** Star (inner < outer) or regular polygon (inner = undefined). */
export function starPath(cx: number, cy: number, outer: number, points: number, inner?: number, rotDeg = -90): Subpath {
  const pts: Pt[] = [];
  const steps = inner === undefined ? points : points * 2;
  for (let i = 0; i < steps; i++) {
    const r = inner === undefined || i % 2 === 0 ? outer : inner;
    const a = ((rotDeg + (i * 360) / steps) * Math.PI) / 180;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return polygonPath(pts);
}

/** Make an anchor smooth: handles collinear, each a third of the way to its neighbour. */
export function smoothAnchor(prev: Pt | null, s: Seg, next: Pt | null): Seg {
  if (!prev || !next) return s;
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const dIn = Math.hypot(s.x - prev.x, s.y - prev.y) / 3;
  const dOut = Math.hypot(next.x - s.x, next.y - s.y) / 3;
  return { ...s, ix: -ux * dIn, iy: -uy * dIn, ox: ux * dOut, oy: uy * dOut };
}

export function isCorner(s: Seg): boolean {
  return s.ix === 0 && s.iy === 0 && s.ox === 0 && s.oy === 0;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Fast parser for SVG path data without arcs (M L H V C S Q T Z, any case).
 * Returns null when the data contains arcs, so the caller can fall back to the
 * full parser. Quadratics are raised to cubics. Coordinates round to 0.001.
 */
export function parseSimpleD(d: string): Subpath[] | null {
  if (/[aA]/.test(d)) return null;
  const toks = d.match(/[MmLlHhVvCcSsQqTtZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!toks) return [];
  const out: Subpath[] = [];
  let cur: Subpath | null = null;
  let x = 0, y = 0, sx = 0, sy = 0;
  let cmd = "";
  let i = 0;
  let lastC: { x: number; y: number } | null = null; // last cubic control (absolute) for S
  let lastQ: { x: number; y: number } | null = null;
  const nextNum = () => parseFloat(toks[i++]);
  const isNum = () => i < toks.length && !/^[A-Za-z]$/.test(toks[i]);
  const start = (px: number, py: number) => {
    cur = { closed: false, segs: [seg(r3(px), r3(py))] };
    out.push(cur);
  };
  const lineTo = (px: number, py: number) => {
    if (!cur) start(x, y);
    cur!.segs.push(seg(r3(px), r3(py)));
  };
  const cubicTo = (c1x: number, c1y: number, c2x: number, c2y: number, px: number, py: number) => {
    if (!cur) start(x, y);
    const segs = cur!.segs;
    const prev = segs[segs.length - 1];
    prev.ox = r3(c1x - prev.x);
    prev.oy = r3(c1y - prev.y);
    segs.push(seg(r3(px), r3(py), r3(c2x - px), r3(c2y - py)));
  };
  while (i < toks.length) {
    if (!isNum()) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    if (C === "Z") {
      const c = cur as Subpath | null;
      if (c) {
        c.closed = true;
        const s = c.segs;
        // A closing segment that lands on the start is implied by "closed".
        if (s.length > 1) {
          const last = s[s.length - 1];
          if (Math.abs(last.x - s[0].x) < 1e-6 && Math.abs(last.y - s[0].y) < 1e-6) {
            s[0].ix = last.ix;
            s[0].iy = last.iy;
            s.pop();
          }
        }
      }
      x = sx;
      y = sy;
      cur = null;
      lastC = lastQ = null;
      continue;
    }
    if (!isNum()) continue;
    switch (C) {
      case "M": {
        x = ox + nextNum();
        y = oy + nextNum();
        sx = x;
        sy = y;
        start(x, y);
        cmd = rel ? "l" : "L";
        lastC = lastQ = null;
        break;
      }
      case "L":
        x = ox + nextNum();
        y = oy + nextNum();
        lineTo(x, y);
        lastC = lastQ = null;
        break;
      case "H":
        x = ox + nextNum();
        lineTo(x, y);
        lastC = lastQ = null;
        break;
      case "V":
        y = oy + nextNum();
        lineTo(x, y);
        lastC = lastQ = null;
        break;
      case "C": {
        const c1x = ox + nextNum(), c1y = oy + nextNum(), c2x = ox + nextNum(), c2y = oy + nextNum();
        const px = ox + nextNum(), py = oy + nextNum();
        cubicTo(c1x, c1y, c2x, c2y, px, py);
        lastC = { x: c2x, y: c2y };
        lastQ = null;
        x = px;
        y = py;
        break;
      }
      case "S": {
        const c1x = lastC ? 2 * x - lastC.x : x, c1y = lastC ? 2 * y - lastC.y : y;
        const c2x = ox + nextNum(), c2y = oy + nextNum(), px = ox + nextNum(), py = oy + nextNum();
        cubicTo(c1x, c1y, c2x, c2y, px, py);
        lastC = { x: c2x, y: c2y };
        lastQ = null;
        x = px;
        y = py;
        break;
      }
      case "Q":
      case "T": {
        let qx: number, qy: number;
        if (C === "Q") {
          qx = ox + nextNum();
          qy = oy + nextNum();
        } else {
          qx = lastQ ? 2 * x - lastQ.x : x;
          qy = lastQ ? 2 * y - lastQ.y : y;
        }
        const px = ox + nextNum(), py = oy + nextNum();
        cubicTo(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), px + (2 / 3) * (qx - px), py + (2 / 3) * (qy - py), px, py);
        lastQ = { x: qx, y: qy };
        lastC = null;
        x = px;
        y = py;
        break;
      }
      default:
        i++;
    }
  }
  return out.filter((sp) => sp.segs.length > 0);
}

// 2D affine math. Pure; the convention matches SVG: a point p maps to
// (a*x + c*y + e, b*x + d*y + f). multiply(A, B) applies B first, then A.
import type { Mat, Pt } from "./types";

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

export function multiply(A: Mat, B: Mat): Mat {
  const [a1, b1, c1, d1, e1, f1] = A;
  const [a2, b2, c2, d2, e2, f2] = B;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

/** Compose left to right in application order: chain(A, B, C) applies A, then B, then C. */
export function chain(...ms: Mat[]): Mat {
  return ms.reduce((acc, m) => multiply(m, acc), IDENTITY);
}

export function translate(x: number, y: number): Mat {
  return [1, 0, 0, 1, x, y];
}

export function scale(sx: number, sy = sx): Mat {
  return [sx, 0, 0, sy, 0, 0];
}

export function rotate(deg: number): Mat {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, s, -s, c, 0, 0];
}

/** Rotate about a point. */
export function rotateAbout(deg: number, p: Pt): Mat {
  return chain(translate(-p.x, -p.y), rotate(deg), translate(p.x, p.y));
}

export function scaleAbout(sx: number, sy: number, p: Pt): Mat {
  return chain(translate(-p.x, -p.y), scale(sx, sy), translate(p.x, p.y));
}

/** Reflect across the line through `p` at `deg` degrees. */
export function reflectAcross(p: Pt, deg: number): Mat {
  const r = (2 * deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return chain(translate(-p.x, -p.y), [c, s, s, -c, 0, 0], translate(p.x, p.y));
}

export function apply(m: Mat, p: Pt): Pt {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** Apply only the linear part (for vectors such as Bezier handles). */
export function applyVec(m: Mat, v: Pt): Pt {
  return { x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y };
}

export function invert(m: Mat): Mat {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return IDENTITY;
  const ia = d / det;
  const ib = -b / det;
  const ic = -c / det;
  const id = a / det;
  return [ia, ib, ic, id, -(ia * e + ic * f), -(ib * e + id * f)];
}

export function isIdentity(m: Mat): boolean {
  return m.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9);
}

function n(v: number): string {
  const r = Math.round(v * 1e5) / 1e5;
  return Object.is(r, -0) ? "0" : String(r);
}

export function toSvg(m: Mat): string | undefined {
  if (isIdentity(m)) return undefined;
  if (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1) return `translate(${n(m[4])} ${n(m[5])})`;
  return `matrix(${m.map(n).join(" ")})`;
}

/** Uniform-ish scale factor of a matrix (geometric mean of the axis scales). */
export function scaleFactor(m: Mat): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/** Parse an SVG transform attribute into a matrix. Unknown parts are ignored. */
export function parseTransform(attr: string | null | undefined): Mat {
  if (!attr) return IDENTITY;
  let m: Mat = IDENTITY;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(attr))) {
    const args = match[2]
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    let t: Mat = IDENTITY;
    switch (match[1]) {
      case "matrix":
        if (args.length === 6) t = args as Mat;
        break;
      case "translate":
        t = translate(args[0] ?? 0, args[1] ?? 0);
        break;
      case "scale":
        t = scale(args[0] ?? 1, args[1] ?? args[0] ?? 1);
        break;
      case "rotate":
        t = args.length >= 3 ? rotateAbout(args[0], { x: args[1], y: args[2] }) : rotate(args[0] ?? 0);
        break;
      case "skewX":
        t = [1, 0, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case "skewY":
        t = [1, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    // SVG transform lists apply right to left; m = m · t.
    m = multiply(m, t);
  }
  return m;
}

// PURE functions only. This is the one place correctness matters independent of
// rendering, so it stays free of DOM and React and is unit-tested. PRD §3, §8.
import type { Box, Center, RepeatParams } from "../types";

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Compact number formatter so transform strings stay readable (and -0 -> 0). */
function f(n: number): string {
  const r = Math.round(n * 1e4) / 1e4;
  return Object.is(r, -0) ? "0" : String(r);
}

export function angleStep(count: number): number {
  return 360 / count;
}

/**
 * The full transform string for copy `i` of the repeat, relative to the
 * repeat-root local origin (which carries translate(cx,cy)). Instances never
 * reference the center. PRD §8.
 */
export function instanceTransform(p: RepeatParams, i: number): string {
  return `${instanceSpokeTransform(p, i)} ${instanceLocalTransform(p, i)}`;
}

export function instanceSpokeTransform(p: RepeatParams, i: number): string {
  const angle = p.angleOffset + i * angleStep(p.count);
  return `rotate(${f(angle)}) translate(${f(p.radiusOffset)},0)`;
}

export function instanceLocalTransform(p: RepeatParams, i: number): string {
  const angle = p.angleOffset + i * angleStep(p.count);
  const scale = (1 + i * p.scaleStep) * p.sourceScale; // scaleStep can be negative

  const localOrientation =
    p.orientationMode === "rotateWithCircle"
      ? // copy faces outward along its spoke
        `rotate(${f(p.sourceRotation)})`
      : // cancel the spoke angle: identical screen orientation for every copy
        `rotate(${f(p.sourceRotation - angle)})`;

  return `${localOrientation} scale(${f(scale)})`;
}

export function instanceOpacity(p: RepeatParams, i: number): number {
  return clamp(1 + i * p.opacityStep, 0, 1);
}

/**
 * Re-pivot a layer's repeat around `pivot`, keeping copy 0 exactly where it is
 * on screen (position, orientation, size). Used when a multi-selection is
 * radially repeated: every selected layer gets the SAME pivot, so the composite
 * arrangement revolves as one — the same technique as a single layer, whose
 * motif parts all share one center. Re-pivoting onto the layer's own center is
 * the identity.
 */
export function repivotParams(
  params: RepeatParams,
  center: Center,
  scale: number,
  pivot: Center
): { params: RepeatParams; center: Center } {
  const a0 = (params.angleOffset * Math.PI) / 180;
  // Copy 0's anchor in world space: center + scale·R(angleOffset)·(radiusOffset, 0).
  const ax = center.x + scale * params.radiusOffset * Math.cos(a0);
  const ay = center.y + scale * params.radiusOffset * Math.sin(a0);
  const dx = ax - pivot.x;
  const dy = ay - pivot.y;
  const radiusOffset = Math.hypot(dx, dy) / (scale || 1);
  // At radius 0 the spoke direction is undefined; keep the old angle.
  const angleOffset = radiusOffset < 1e-9 ? params.angleOffset : (Math.atan2(dy, dx) * 180) / Math.PI;
  // In rotateWithCircle mode copy 0's world rotation is angleOffset + sourceRotation,
  // so compensate for the new spoke angle; keepUpright cancels the spoke angle
  // (world rotation = sourceRotation alone) and needs no change.
  const sourceRotation =
    params.orientationMode === "rotateWithCircle"
      ? params.sourceRotation + params.angleOffset - angleOffset
      : params.sourceRotation;
  return {
    params: { ...params, radiusOffset, angleOffset, sourceRotation },
    center: { x: pivot.x, y: pivot.y },
  };
}

/** range(n) -> [0, 1, ..., n-1] */
export function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

/**
 * A representative, evenly-spaced subset of instance indices for the drag-time
 * fidelity fallback. Preserves the gestalt of the pattern while dragging. PRD §9.
 */
export function subsetIndices(count: number, cap: number): number[] {
  if (count <= cap) return range(count);
  const out: number[] = [];
  for (let k = 0; k < cap; k++) {
    const i = Math.round((k * count) / cap);
    if (out[out.length - 1] !== i) out.push(i);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Seam handling
//
// Copies paint in one order and in SVG later = on top, so the over/under
// relationship is consistent the whole way around EXCEPT the wrap, where the
// last-painted copy sits over the first — the spiral "wants" the opposite. That
// single inconsistent adjacency is THE seam, and it is topologically conserved:
// no single global paint order can avoid it (the card-loop paradox).
//
// We do NOT try to hide it by clipping the ring into pieces (straight radial
// clip lines slice any motif wide enough to straddle them). Instead the seam is
// a LOCAL fix: paint every copy once in `paintOrder`, then redraw only the wrap
// copy (the bottom of the stack) on top, masked by the alpha of its seam
// neighbour so it shows only in their overlap. That makes the seam junction look
// identical to every other junction. See LayerArt's tuck pairs. `paintOffset`
// just chooses which angular gap the (now-hidden) seam lands in.
// ---------------------------------------------------------------------------

/**
 * The order copies are painted (= z-order), rotated by paintOffset. The seam
 * falls between the last entry and the first. Each entry is a true copy index,
 * so geometry is unchanged — only z-order moves. Relocating the seam. PRD seam.
 */
export function paintOrder(count: number, paintOffset: number): number[] {
  const off = ((Math.round(paintOffset) % count) + count) % count;
  const out: number[] = [];
  for (let k = 0; k < count; k++) out.push((off + k) % count);
  return out;
}

/** Largest |scale| across copies — used to size the wedge so it covers every
 *  (possibly scaled) petal. */
export function maxAbsScale(p: RepeatParams): number {
  let m = 1;
  for (let i = 0; i < p.count; i++) m = Math.max(m, Math.abs(1 + i * p.scaleStep));
  return m * Math.abs(p.sourceScale);
}

/** Half-extent of a layer's artwork from its center: the farthest a (possibly
 *  scaled) copy reaches. Used for the on-canvas selection bounding box and
 *  export bounds. Depends on radius + motif size + scale — NOT the center. */
export function boundsReach(p: RepeatParams, box: Box): number {
  return p.radiusOffset + 0.5 * Math.hypot(box.width, box.height) * maxAbsScale(p);
}

/**
 * The seam-tuck pairs: which copies to redraw on top, and which copy masks each
 * redraw. The wrap copy (first in the paint order, i.e. the bottom of the stack)
 * is lifted over the copies it dives under at the seam. `depth` (= seamBlend) is
 * how many of those top neighbours to cover — 1 fixes the seam itself; >1 also
 * tucks the wrap copy over deeper neighbours for motifs wide enough to overlap
 * several. Every pair lifts the SAME wrap copy over a TOP copy, so it can never
 * invert a junction that was already consistent. Depends only on count + offset.
 */
export function seamTuckPairs(count: number, paintOffset: number, depth: number): { top: number; mask: number }[] {
  if (count < 2) return [];
  const order = paintOrder(count, paintOffset);
  const top = order[0]; // the wrap copy: painted first, so currently underneath
  const n = Math.min(count - 1, Math.max(1, Math.round(depth || 1)));
  const pairs: { top: number; mask: number }[] = [];
  for (let k = 0; k < n; k++) {
    const mask = order[order.length - 1 - k]; // the k-th copy from the top of the stack
    if (mask !== top) pairs.push({ top, mask });
  }
  return pairs;
}

// Modifier expansion: turn a node plus its modifier stack into a list of copies.
// Pure and unit-tested. Every modifier works in the node's PARENT space, and a
// later modifier wraps the earlier ones: copy matrix = M_last ∘ … ∘ M_first.
import type { Mat, Modifier, Pt, SceneNode } from "./types";
import { IDENTITY, apply, chain, multiply, reflectAcross, rotate, rotateAbout, scaleAbout, translate } from "./matrix";
import type { Box } from "./pathGeom";
import { boxCenter } from "./pathGeom";

export interface Copy {
  /** Parent-space matrix applied on top of the node's own transform. */
  m: Mat;
  /** Color shift toward `color` by `amount` (echo color ramps). */
  tint: { color: string; amount: number } | null;
  opacity: number;
  /** 0..1 position around the ring / along the stack, used to stagger motion. */
  phase: number;
  /** Unit vector pointing away from the ring center, in pre-copy space (for "radiate"). */
  out: Pt;
}

/** The single copy a node has without modifiers. */
export function identityCopy(): Copy {
  return { m: IDENTITY, tint: null, opacity: 1, phase: 0, out: { x: 0, y: -1 } };
}

function unit(dx: number, dy: number): Pt {
  const len = Math.hypot(dx, dy);
  return len < 1e-9 ? { x: 0, y: -1 } : { x: dx / len, y: dy / len };
}

/** Deterministic PRNG so a scatter layout is stable for a given seed. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Ripple phase for copy j of n around a ring. One wave per ring makes radiate
 * swing the whole ring off-center (every copy's offset adds up on one side), so
 * the ripple runs floor(n/2) waves: alternating copies on an even ring, and never
 * the single lopsided wave. Rings of 3 or fewer move in sync.
 */
export function ripplePhase(j: number, n: number): number {
  const waves = Math.floor(n / 2);
  if (waves < 2) return 0;
  return ((j * waves) % n) / n;
}

export function radialAngles(count: number, sweep: number, angle: number): number[] {
  const n = Math.max(1, Math.round(count));
  const full = sweep >= 0.999;
  const step = full ? 360 / n : n > 1 ? (sweep * 360) / (n - 1) : 0;
  return Array.from({ length: n }, (_, j) => angle + j * step);
}

/**
 * Apply one modifier to a list of copies. `base` is the node's parent-space
 * bounding box before any modifier, which supplies the pivot for echo steps and
 * the spoke direction for radial repeats.
 */
export function applyModifier(copies: Copy[], mod: Modifier, base: Box): Copy[] {
  if (!mod.enabled) return copies;
  const c0 = boxCenter(base);
  switch (mod.kind) {
    case "radial": {
      const u = unit(c0.x - mod.center.x, c0.y - mod.center.y);
      const push = translate(u.x * mod.radius, u.y * mod.radius);
      const spokeDeg = (Math.atan2(u.y, u.x) * 180) / Math.PI;
      const mirror = reflectAcross(mod.center, spokeDeg);
      const angles = radialAngles(mod.count, mod.sweep, mod.angle);
      const out: Copy[] = [];
      angles.forEach((a, j) => {
        let place: Mat;
        if (mod.rotateCopies) {
          place = rotateAbout(a, mod.center);
        } else {
          // Move the pushed center along the circle without turning the copy.
          const pc = { x: c0.x + u.x * mod.radius, y: c0.y + u.y * mod.radius };
          const moved = apply(rotateAbout(a, mod.center), pc);
          place = translate(moved.x - pc.x, moved.y - pc.y);
        }
        const flip = mod.mirror && j % 2 === 1;
        const local = flip ? multiply(mirror, push) : push;
        const ringM = multiply(place, local);
        const outVec = mod.rotateCopies ? u : apply(rotate(a), u);
        for (const c of copies) {
          out.push({
            m: multiply(ringM, c.m),
            tint: c.tint,
            opacity: c.opacity,
            phase: ripplePhase(j, angles.length),
            out: mod.rotateCopies ? u : outVec,
          });
        }
      });
      return mod.reverseOverlap ? out.reverse() : out;
    }
    case "echo": {
      const n = Math.max(1, Math.round(mod.count));
      const sp = mod.spacing ?? 1;
      const stack: Copy[][] = [];
      for (let k = 0; k < n; k++) {
        const t = n > 1 ? k / (n - 1) : 0;
        const ks = k * sp; // fractional step position along the trail
        const s = Math.pow(mod.scale, ks);
        const step = chain(scaleAbout(s, s, c0), rotateAbout(mod.rotate * ks, c0), translate(mod.dx * ks, mod.dy * ks));
        stack.push(
          copies.map((c) => ({
            m: multiply(step, c.m),
            tint: mod.colorTo && k > 0 ? { color: mod.colorTo, amount: mod.colorAmount * t } : c.tint,
            opacity: c.opacity * (1 + (mod.opacityTo - 1) * t),
            phase: c.phase,
            out: c.out,
          }))
        );
      }
      // Paint order: with the original on top, draw the farthest echo first.
      const ordered = mod.originalOnTop ? stack.reverse() : stack;
      return ordered.flat();
    }
    case "mirror": {
      const r = reflectAcross(mod.origin, mod.angle);
      return [...copies, ...copies.map((c) => ({ ...c, m: multiply(r, c.m) }))];
    }
    case "scatter": {
      const rnd = mulberry32(mod.seed);
      const out: Copy[] = mod.keepOriginal ? [...copies] : [];
      const n = Math.max(0, Math.round(mod.count));
      for (let k = 0; k < n; k++) {
        const ang = rnd() * Math.PI * 2;
        // sqrt for an even spread over the ring's area.
        const r0 = mod.innerRadius;
        const r1 = Math.max(r0, mod.outerRadius);
        const r = Math.sqrt(r0 * r0 + rnd() * (r1 * r1 - r0 * r0));
        const p = { x: mod.center.x + Math.cos(ang) * r, y: mod.center.y + Math.sin(ang) * r };
        const s = mod.scaleMin + rnd() * (mod.scaleMax - mod.scaleMin);
        const rot = (rnd() - 0.5) * mod.rotateRange;
        const place = chain(scaleAbout(s, s, c0), rotateAbout(rot, c0), translate(p.x - c0.x, p.y - c0.y));
        // "out" lives in pre-copy space, so undo this copy's random turn.
        for (const c of copies) out.push({ ...c, m: multiply(place, c.m), phase: k / Math.max(1, n), out: apply(rotate(-rot), unit(p.x - mod.center.x, p.y - mod.center.y)) });
      }
      return out;
    }
  }
}

export function expandCopies(modifiers: Modifier[], base: Box): Copy[] {
  return modifiers.reduce<Copy[]>((acc, m) => applyModifier(acc, m, base), [identityCopy()]);
}

/** The pivot a node's whole-node spin turns around: the last radial/scatter center, else its own center. */
export function motionPivot(modifiers: Modifier[], base: Box): Pt {
  for (let i = modifiers.length - 1; i >= 0; i--) {
    const m = modifiers[i];
    if (!m.enabled) continue;
    if (m.kind === "radial" || m.kind === "scatter") return m.center;
  }
  return boxCenter(base);
}

export function countCopies(modifiers: Modifier[]): number {
  let n = 1;
  for (const m of modifiers) {
    if (!m.enabled) continue;
    if (m.kind === "radial" || m.kind === "echo") n *= Math.max(1, Math.round(m.count));
    else if (m.kind === "mirror") n *= 2;
    else if (m.kind === "scatter") n = n * (Math.round(m.count) + (m.keepOriginal ? 1 : 0));
  }
  return n;
}

/**
 * Carry a node's modifiers through a parent-space transform applied to the node
 * (move, scale, rotate), so a ring moves, scales and turns with its source
 * instead of distorting.
 */
export function transformModifiers(mods: Modifier[], M: Mat): Modifier[] {
  const s = Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2]));
  const rot = (Math.atan2(M[1], M[0]) * 180) / Math.PI;
  const flipped = M[0] * M[3] - M[1] * M[2] < 0;
  return mods.map((m) => {
    switch (m.kind) {
      case "radial":
        return { ...m, center: apply(M, m.center), radius: m.radius * s };
      case "echo": {
        const v = { x: M[0] * m.dx + M[2] * m.dy, y: M[1] * m.dx + M[3] * m.dy };
        return { ...m, dx: v.x, dy: v.y, rotate: flipped ? -m.rotate : m.rotate };
      }
      case "mirror":
        return { ...m, origin: apply(M, m.origin), angle: m.angle + rot };
      case "scatter":
        return { ...m, center: apply(M, m.center), innerRadius: m.innerRadius * s, outerRadius: m.outerRadius * s };
    }
  });
}

/** Move a node by `M` in its parent's space, taking the centers of its repeats along. */
export function moveNodeBy<N extends SceneNode>(n: N, M: Mat): N {
  return { ...n, transform: chain(n.transform, M), modifiers: transformModifiers(n.modifiers, M) };
}

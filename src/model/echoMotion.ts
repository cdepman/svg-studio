// Echo motion: Echo settings that glide over a loop (trail direction, scale
// step, turn step, spacing). Unlike the other motions this can't be a single
// CSS transform, because every copy's matrix depends on the animated values.
// The live canvas recomputes the copies each frame; export samples them into
// per-copy CSS keyframes. Both read the pose from `modifiersAt`.
import type { EchoModifier, EchoMotion, Mat, Modifier, Motion } from "./types";
import { hasEchoMotion } from "./defaults";
import { expandCopies } from "./modifiers";
import type { Box } from "./pathGeom";

/** 0 at rest, 1 at mid-loop, eased in and out. */
function sway(phase: number): number {
  return (1 - Math.cos(phase * Math.PI * 2)) / 2;
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

/** The echo modifier as it looks at loop phase 0..1. */
export function echoAt(m: EchoModifier, e: EchoMotion, phase: number): EchoModifier {
  const u = sway(phase);
  let turn = 0;
  if (e.orbit === "cw") turn = phase * 360;
  else if (e.orbit === "ccw") turn = -phase * 360;
  else if (e.orbit === "swing") turn = (e.arc / 2) * Math.sin(phase * Math.PI * 2);
  const r = (turn * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const sp = m.spacing ?? 1;
  return {
    ...m,
    dx: m.dx * cos - m.dy * sin,
    dy: m.dx * sin + m.dy * cos,
    // Lerp the scale step in log space so growing and shrinking feel even.
    scale: e.scaleTo !== null && m.scale > 0 && e.scaleTo > 0 ? Math.exp(lerp(Math.log(m.scale), Math.log(e.scaleTo), u)) : m.scale,
    rotate: e.rotateTo !== null ? lerp(m.rotate, e.rotateTo, u) : m.rotate,
    spacing: e.spacingTo !== null ? lerp(sp, e.spacingTo, u) : sp,
  };
}

/** The node's enabled modifiers posed at loop phase 0..1 (unchanged if it has no echo motion). */
export function modifiersAt(mods: Modifier[], motion: Motion | undefined, phase: number): Modifier[] {
  const e = motion?.echo;
  if (!e || !hasEchoMotion(motion)) return mods;
  return mods.map((m) => (m.kind === "echo" ? echoAt(m, e, phase) : m));
}

export function nodeHasEchoMotion(mods: Modifier[], motion: Motion | undefined): boolean {
  return hasEchoMotion(motion) && mods.some((m) => m.enabled && m.kind === "echo");
}

/** Copy matrices at a phase. */
export function echoPose(mods: Modifier[], motion: Motion | undefined, base: Box, phase: number): Mat[] {
  return expandCopies(modifiersAt(mods, motion, phase), base).map((c) => c.m);
}

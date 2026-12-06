// Live playback of Echo motion: each frame, re-pose the copies of every node
// with echo motion by writing their transform attributes directly (React
// renders the rest pose; this only touches the copy wrappers it tagged with
// data-ea / data-ei). Pausing freezes the current pose.
import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Doc, Mat, Modifier, Motion, SceneNode } from "../model/types";
import { walk } from "../model/tree";
import { baseBounds } from "../model/bounds";
import { echoPose, nodeHasEchoMotion } from "../model/echoMotion";
import { toSvg } from "../model/matrix";
import type { Box } from "../model/pathGeom";

interface Target {
  id: string;
  mods: Modifier[];
  motion: Motion;
  base: Box;
  period: number;
  els: SVGGElement[];
}

export function useEchoMotion(svgRef: RefObject<SVGSVGElement>, doc: Doc, playing: boolean) {
  // Seconds of playback so far; survives edits and pauses so the loop doesn't jump.
  const clock = useRef(0);

  // Layout effect: re-pose before paint so an edit never flashes the rest pose.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const targets: Target[] = [];
    const visit = (n: SceneNode) => {
      const mods = n.modifiers.filter((m) => m.enabled);
      if (!nodeHasEchoMotion(mods, n.motion)) return;
      const base = baseBounds(doc, n);
      if (!base) return;
      const els = Array.from(svg.querySelectorAll<SVGGElement>(`[data-ea="${CSS.escape(n.id)}"]`));
      if (els.length) targets.push({ id: n.id, mods, motion: n.motion!, base, period: n.motion!.echo!.period, els });
    };
    walk(doc.children, visit);
    for (const m of doc.monads) walk(m.children, visit);
    if (!targets.length) return;

    const pose = (t: number) => {
      for (const tg of targets) {
        const phase = (t / tg.period) % 1;
        const mats: Mat[] = echoPose(tg.mods, tg.motion, tg.base, phase);
        for (const el of tg.els) {
          const i = Number(el.dataset.ei);
          const m = mats[i];
          if (!m) continue;
          const tr = toSvg(m);
          if (tr) el.setAttribute("transform", tr);
          else el.removeAttribute("transform");
        }
      }
    };

    pose(clock.current);
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      // Cap the step so a backgrounded tab doesn't lurch forward on return.
      clock.current += Math.min(0.1, (now - last) / 1000);
      last = now;
      pose(clock.current);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [svgRef, doc, playing]);
}

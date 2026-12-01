// Motion is plain CSS keyframes inside the SVG, so the live canvas and an
// exported animated SVG play identically, and playback costs no JavaScript.
import type { Doc, SceneNode } from "../model/types";
import { hasMotion } from "../model/defaults";
import { walk } from "../model/tree";

export type MotionPart = "spin" | "cspin" | "pulse" | "rad";

export function motionClass(nodeId: string, part: MotionPart): string {
  return `mv-${part}-${nodeId}`;
}

function nodeCss(n: SceneNode): string {
  const m = n.motion;
  if (!m || !hasMotion(m)) return "";
  const css: string[] = [];
  if (m.spin) {
    const period = 360 / Math.abs(m.spin);
    const to = m.spin > 0 ? 360 : -360;
    css.push(`@keyframes k-spin-${n.id}{from{transform:rotate(0deg)}to{transform:rotate(${to}deg)}}`);
    css.push(`.${motionClass(n.id, "spin")}{animation:k-spin-${n.id} ${period.toFixed(3)}s linear infinite}`);
  }
  if (m.copySpin) {
    const period = 360 / Math.abs(m.copySpin);
    const to = m.copySpin > 0 ? 360 : -360;
    css.push(`@keyframes k-cspin-${n.id}{from{transform:rotate(0deg)}to{transform:rotate(${to}deg)}}`);
    css.push(`.${motionClass(n.id, "cspin")}{animation:k-cspin-${n.id} ${period.toFixed(3)}s linear infinite}`);
  }
  if (m.pulse.amount) {
    const peak = 1 + m.pulse.amount;
    css.push(`@keyframes k-pulse-${n.id}{0%,100%{transform:scale(1)}50%{transform:scale(${peak})}}`);
    css.push(`.${motionClass(n.id, "pulse")}{animation:k-pulse-${n.id} ${m.pulse.period}s ease-in-out infinite}`);
  }
  if (m.radiate.amount) {
    css.push(
      `@keyframes k-rad-${n.id}{0%,100%{transform:translate(0px,0px)}50%{transform:translate(calc(var(--ox) * 1px),calc(var(--oy) * 1px))}}`
    );
    css.push(`.${motionClass(n.id, "rad")}{animation:k-rad-${n.id} ${m.radiate.period}s ease-in-out infinite}`);
  }
  return css.join("\n");
}

/** All keyframes and classes for a document. transform-origin 0 0 because each
 *  animated group is wrapped in translate(pivot) … translate(-pivot). */
export function motionCss(doc: Doc): string {
  const parts: string[] = ["[class^='mv-']{transform-origin:0 0;transform-box:view-box}", ".rrs-paused [class^='mv-']{animation-play-state:paused!important}"];
  const visit = (n: SceneNode) => {
    const c = nodeCss(n);
    if (c) parts.push(c);
  };
  walk(doc.children, visit);
  for (const m of doc.monads) walk(m.children, visit);
  return parts.length > 2 ? parts.join("\n") : "";
}

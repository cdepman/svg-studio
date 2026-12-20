// Rebuild some structure for flat imports.
//
// Converting an .ai file through PDF throws away Illustrator's groups: what
// comes out is one long list of shapes. The stacking order survives, though,
// and a radial design is drawn band by band, so consecutive shapes that share
// a fill and stroke are almost always one band of the design (all the peach
// ribbons, all the blue darts). Grouping those runs turns hundreds of loose
// layers into a few dozen meaningful ones without changing how anything looks,
// because only neighbours in the stack are grouped.
import type { Paint, SceneNode } from "../model/types";
import { newGroup } from "../model/defaults";
import { parseHex } from "../model/color";

function paintKey(p: Paint): string {
  if (p.kind === "none") return "none";
  if (p.kind === "solid") return p.color.toLowerCase();
  return `${p.kind}:${p.stops.map((s) => `${s.color}@${s.offset.toFixed(2)}/${s.opacity}`).join(",")}`;
}

/** Shapes with the same key look like the same "ink". Null: never group this node. */
function styleKey(n: SceneNode): string | null {
  if (n.type !== "path" || n.modifiers.length || n.motion || !n.visible) return null;
  const s = n.style;
  const stroke = s.stroke.kind === "none" ? "none" : `${paintKey(s.stroke)}/${s.strokeWidth.toFixed(2)}/${s.strokeOpacity}`;
  return `${paintKey(s.fill)}/${s.fillOpacity}|${stroke}|${n.opacity}`;
}

/** A plain-language name for a color: "Light pink", "Dark blue", "Grey". */
export function colorName(hex: string): string {
  const rgb = parseHex(hex);
  if (!rgb) return "Color";
  const [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l > 0.95) return "White";
  if (l < 0.08) return "Black";
  if (s < 0.12) return l > 0.65 ? "Light grey" : l < 0.35 ? "Dark grey" : "Grey";
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  let base: string;
  if (h < 15 || h >= 345) base = "red";
  else if (h < 40) base = l < 0.4 ? "brown" : s < 0.6 && l > 0.7 ? "peach" : "orange";
  else if (h < 65) base = "yellow";
  else if (h < 160) base = "green";
  else if (h < 195) base = "teal";
  else if (h < 250) base = "blue";
  else if (h < 290) base = "purple";
  else base = l > 0.6 ? "pink" : "magenta";
  if (base === "red" && l > 0.7) base = "pink";
  const tone = base === "peach" || base === "brown" ? "" : l > 0.75 ? "light " : l < 0.3 ? "dark " : "";
  const name = tone + base;
  return name[0].toUpperCase() + name.slice(1);
}

function runName(n: SceneNode, count: number): string {
  if (n.type !== "path") return "Group";
  const { fill, stroke } = n.style;
  let what: string;
  if (fill.kind === "solid") what = `${colorName(fill.color)} shapes`;
  else if (fill.kind === "linear" || fill.kind === "radial") what = `${colorName(fill.stops[Math.floor(fill.stops.length / 2)]?.color ?? "#888888")} gradient shapes`;
  else if (stroke.kind === "solid") what = `${colorName(stroke.color)} lines`;
  else if (stroke.kind !== "none") what = "Gradient lines";
  else what = "Shapes";
  return `${what} (${count})`;
}

const MAX_PERIOD = 60;

/**
 * Group what repeats in the stack. Two patterns, both only ever joining
 * neighbours (so nothing changes visually):
 *  - a run of same-ink shapes: A A A A            → one group
 *  - a motif drawn several times: A B C A B C A B C → a group of "Copy" groups,
 *    which is what a radial repeat looks like after conversion
 * Leaves short lists alone, and returns the same array when nothing repeats.
 */
export function groupRuns(nodes: SceneNode[], minList = 12): SceneNode[] {
  if (nodes.length < minList) return nodes;
  const keys = nodes.map(styleKey);
  const out: SceneNode[] = [];
  let grouped = 0;
  for (let i = 0; i < nodes.length; ) {
    if (keys[i] === null) {
      out.push(nodes[i++]);
      continue;
    }
    // Best period at i: p = 1 is a plain run; p > 1 is a repeated motif.
    let bestP = 1, bestK = 1;
    while (i + bestK < nodes.length && keys[i + bestK] === keys[i]) bestK++;
    for (let p = 2; p <= MAX_PERIOD && i + 2 * p <= nodes.length; p++) {
      // The motif itself must be clean (no ungroupable node) and not one ink throughout.
      let ok = true, mixed = false;
      for (let a = 0; a < p && ok; a++) {
        if (keys[i + a] === null) ok = false;
        if (keys[i + a] !== keys[i]) mixed = true;
      }
      if (!ok) break;
      if (!mixed) continue;
      let k = 1;
      outer: while (i + (k + 1) * p <= nodes.length) {
        for (let a = 0; a < p; a++) if (keys[i + k * p + a] !== keys[i + a]) break outer;
        k++;
      }
      // Three or more copies, or two copies of a substantial motif.
      if ((k >= 3 || (k === 2 && p >= 4)) && k * p > bestK * bestP) {
        bestP = p;
        bestK = k;
      }
    }
    const len = bestP * bestK;
    if (bestP === 1 && bestK >= 2) {
      out.push(newGroup(nodes.slice(i, i + len), runName(nodes[i], bestK)));
      grouped++;
    } else if (bestP > 1) {
      const copies = Array.from({ length: bestK }, (_, c) => newGroup(nodes.slice(i + c * bestP, i + (c + 1) * bestP), `Copy ${c + 1}`));
      out.push(newGroup(copies, `Repeated piece (${bestP} shapes × ${bestK})`));
      grouped++;
    } else out.push(nodes[i]);
    i += Math.max(1, len);
  }
  return grouped ? out : nodes;
}

/** groupRuns for a whole import: the top level, or the inside of a single wrapper group. */
export function autoGroup(nodes: SceneNode[]): SceneNode[] {
  if (nodes.length === 1 && nodes[0].type === "group" && !nodes[0].clip) {
    const g = nodes[0];
    const kids = groupRuns(g.children);
    return kids === g.children ? nodes : [{ ...g, children: kids }];
  }
  return groupRuns(nodes);
}

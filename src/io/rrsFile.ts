// The .rrs document file (JSON) and migration from version 1 of the app.
import type { Doc, Modifier, Motion, SceneNode } from "../model/types";
import { chain, rotate, scale, translate } from "../model/matrix";
import { defaultMotion, newDoc, newGroup } from "../model/defaults";
import { importSvgText, sanitizeSvgText } from "./importSvg";
import { uid } from "../model/ids";
import { walk } from "../model/tree";

export const RRS_KIND = "radial-repeat-studio";

export function serializeDoc(doc: Doc): string {
  return JSON.stringify({ kind: RRS_KIND, schemaVersion: 2, doc });
}

/** Raw markup is the one place stored HTML reaches the DOM; re-sanitize it on every load. */
export function resanitize(doc: Doc): Doc {
  const fix = (nodes: SceneNode[]): SceneNode[] =>
    nodes.map((n) => {
      if (n.type === "raw") {
        const clean = sanitizeSvgText(`<svg xmlns="http://www.w3.org/2000/svg">${n.markup}</svg>`);
        const inner = new DOMParser().parseFromString(clean, "image/svg+xml").querySelector("svg")?.innerHTML ?? "";
        return { ...n, markup: inner };
      }
      if (n.type === "group") return { ...n, children: fix(n.children) };
      return n;
    });
  return { ...doc, children: fix(doc.children), monads: doc.monads.map((m) => ({ ...m, children: fix(m.children) })) };
}

export function parseRrs(text: string): Doc {
  const raw = JSON.parse(text);
  if (raw?.kind !== RRS_KIND) throw new Error("Not a Radial Repeat Studio file.");
  if (raw.schemaVersion === 2) return resanitize(raw.doc as Doc);
  if (raw.schemaVersion === 1) return migrateV1(raw.doc, raw.name ?? "Imported");
  throw new Error("This file was made by a newer version of the app.");
}

// --- Version 1 documents ---------------------------------------------------

interface V1Layer {
  name?: string;
  visible?: boolean;
  locked?: boolean;
  motif: { innerHtml: string; defs?: string; anchorX: number; anchorY: number };
  params: {
    count: number;
    angleOffset: number;
    radiusOffset: number;
    sourceRotation: number;
    sourceScale: number;
    orientationMode: "rotateWithCircle" | "keepUpright";
    reversePaint?: boolean;
  };
  center: { x: number; y: number };
  scale?: number;
  effects?: {
    individualSpin?: { enabled: boolean; periodSeconds: number; direction: "cw" | "ccw" };
    compositeSpin?: { enabled: boolean; periodSeconds: number; direction: "cw" | "ccw" };
    scalePulse?: { enabled: boolean; periodSeconds: number; amount: number; stagger: boolean };
    radialPulse?: { enabled: boolean; periodSeconds: number; amount: number; stagger: boolean };
  };
}

function v1Motion(e: V1Layer["effects"]): Motion | undefined {
  if (!e) return undefined;
  const m = defaultMotion();
  const rate = (x?: { enabled: boolean; periodSeconds: number; direction: "cw" | "ccw" }) =>
    x?.enabled && x.periodSeconds > 0 ? ((x.direction === "ccw" ? -1 : 1) * 360) / x.periodSeconds : 0;
  m.spin = rate(e.compositeSpin);
  m.copySpin = rate(e.individualSpin);
  if (e.scalePulse?.enabled) m.pulse = { amount: e.scalePulse.amount, period: e.scalePulse.periodSeconds };
  if (e.radialPulse?.enabled) m.radiate = { amount: e.radialPulse.amount, period: e.radialPulse.periodSeconds };
  m.stagger = !!(e.scalePulse?.stagger || e.radialPulse?.stagger);
  return m;
}

/** Convert a v1 layer (one motif in one ring) into a group with a Radial modifier. */
export function migrateLayer(l: V1Layer): SceneNode | null {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg">${l.motif.defs ?? ""}${l.motif.innerHtml}</svg>`;
  let nodes: SceneNode[];
  try {
    nodes = importSvgText(svg).nodes;
  } catch {
    return null;
  }
  if (!nodes.length) return null;
  const p = l.params;
  const upright = p.orientationMode === "keepUpright";
  const T = chain(
    translate(-l.motif.anchorX, -l.motif.anchorY),
    scale(p.sourceScale || 1),
    rotate(upright ? p.sourceRotation - p.angleOffset : p.sourceRotation),
    translate(p.radiusOffset, 0),
    rotate(p.angleOffset),
    scale(l.scale ?? 1),
    translate(l.center.x, l.center.y)
  );
  const g = newGroup(nodes, l.name ?? "Layer", T);
  const radial: Modifier = {
    id: uid("m"),
    kind: "radial",
    enabled: true,
    count: Math.max(1, Math.round(p.count)),
    center: { ...l.center },
    radius: 0,
    angle: 0,
    rotateCopies: !upright,
    mirror: false,
    reverseOverlap: !!p.reversePaint,
    sweep: 1,
  };
  return { ...g, visible: l.visible ?? true, locked: l.locked ?? false, modifiers: p.count > 1 ? [radial] : [], motion: v1Motion(l.effects) };
}

export function migrateV1(v1: { layers?: V1Layer[] } | unknown, name: string): Doc {
  const layers = ((v1 as { layers?: V1Layer[] })?.layers ?? []) as V1Layer[];
  const doc = newDoc(name);
  doc.children = layers.map(migrateLayer).filter(Boolean) as SceneNode[];
  // v1 had no artboard; frame the art.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of layers) {
    const r = Math.abs(l.params.radiusOffset) * (l.scale ?? 1) + 400;
    minX = Math.min(minX, l.center.x - r);
    minY = Math.min(minY, l.center.y - r);
    maxX = Math.max(maxX, l.center.x + r);
    maxY = Math.max(maxY, l.center.y + r);
  }
  if (Number.isFinite(minX)) {
    const shift = translate(-minX, -minY);
    doc.width = Math.round(maxX - minX);
    doc.height = Math.round(maxY - minY);
    doc.children = doc.children.map((n) => ({
      ...n,
      transform: chain(n.transform, shift),
      modifiers: n.modifiers.map((m) => (m.kind === "radial" ? { ...m, center: { x: m.center.x - minX, y: m.center.y - minY } } : m)),
    }));
  }
  void walk;
  return doc;
}

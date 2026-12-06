// Factories for new nodes, modifiers and documents.
import type {
  Doc,
  EchoModifier,
  EchoMotion,
  GroupNode,
  InstanceNode,
  Mat,
  MirrorModifier,
  Modifier,
  ModifierKind,
  Motion,
  PathNode,
  Pt,
  RadialModifier,
  ScatterModifier,
  SceneNode,
  Style,
  Subpath,
} from "./types";
import { IDENTITY } from "./matrix";
import { uid } from "./ids";

export function defaultStyle(fill = "#e0607e"): Style {
  return {
    fill: { kind: "solid", color: fill },
    stroke: { kind: "none" },
    strokeWidth: 2,
    fillOpacity: 1,
    strokeOpacity: 1,
    fillRule: "nonzero",
    lineCap: "round",
    lineJoin: "round",
  };
}

export function strokeStyle(color: string, width: number): Style {
  return { ...defaultStyle(), fill: { kind: "none" }, stroke: { kind: "solid", color }, strokeWidth: width };
}

export function newPath(paths: Subpath[], style: Style, name = "Shape"): PathNode {
  return {
    id: uid(),
    type: "path",
    name,
    visible: true,
    locked: false,
    transform: IDENTITY,
    opacity: 1,
    modifiers: [],
    paths,
    style,
  };
}

export function newGroup(children: SceneNode[], name = "Group", transform: Mat = IDENTITY): GroupNode {
  return { id: uid(), type: "group", name, visible: true, locked: false, transform, opacity: 1, modifiers: [], children };
}

export function newInstance(monadId: string, name: string, transform: Mat = IDENTITY): InstanceNode {
  return { id: uid(), type: "instance", name, visible: true, locked: false, transform, opacity: 1, modifiers: [], monadId };
}

export function newModifier(kind: ModifierKind, base: { center: Pt; w: number; h: number }): Modifier {
  const id = uid("m");
  const size = Math.max(base.w, base.h, 10);
  switch (kind) {
    case "radial": {
      // Put the ring center just below the shape so it fans out like petals.
      const m: RadialModifier = {
        id,
        kind,
        enabled: true,
        count: 8,
        center: { x: base.center.x, y: base.center.y + base.h / 2 + size * 0.15 },
        radius: 0,
        angle: 0,
        rotateCopies: true,
        mirror: false,
        reverseOverlap: false,
        sweep: 1,
      };
      return m;
    }
    case "echo": {
      const m: EchoModifier = {
        id,
        kind,
        enabled: true,
        count: 12,
        dx: size * 0.03,
        dy: size * 0.03,
        scale: 0.97,
        rotate: 0,
        spacing: 1,
        lockLength: true,
        colorTo: "#ffffff",
        colorAmount: 0.6,
        opacityTo: 1,
        originalOnTop: true,
      };
      return m;
    }
    case "mirror": {
      const m: MirrorModifier = { id, kind, enabled: true, origin: { x: base.center.x + base.w / 2, y: base.center.y }, angle: 90 };
      return m;
    }
    case "scatter": {
      const m: ScatterModifier = {
        id,
        kind,
        enabled: true,
        count: 10,
        seed: Math.floor(Math.random() * 1e6),
        center: base.center,
        innerRadius: size * 1.5,
        outerRadius: size * 4,
        scaleMin: 0.3,
        scaleMax: 0.8,
        rotateRange: 360,
        keepOriginal: true,
      };
      return m;
    }
  }
}

export function defaultMotion(): Motion {
  return {
    spin: 0,
    copySpin: 0,
    radiate: { amount: 0, period: 4 },
    pulse: { amount: 0, period: 3 },
    stagger: true,
  };
}

export function hasMotion(m: Motion | undefined): boolean {
  return !!m && (m.spin !== 0 || m.copySpin !== 0 || m.radiate.amount !== 0 || m.pulse.amount !== 0 || hasEchoMotion(m));
}

export function hasEchoMotion(m: Motion | undefined): boolean {
  const e = m?.echo;
  return !!e && e.period > 0 && (e.orbit !== "off" || e.scaleTo !== null || e.rotateTo !== null || e.spacingTo !== null);
}

export function defaultEchoMotion(): EchoMotion {
  return { period: 4, orbit: "off", arc: 90, scaleTo: null, rotateTo: null, spacingTo: null };
}

export function newDoc(name = "Untitled"): Doc {
  return { version: 2, name, width: 2000, height: 2000, background: "#1d1f2b", children: [], monads: [] };
}

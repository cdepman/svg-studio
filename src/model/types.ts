// The document model. Everything here is plain JSON so a document round-trips
// through IndexedDB, `.rrs` files and undo history without custom encoding.
//
// The shape in one sentence: a document is a tree of nodes; any node can carry
// an ordered stack of modifiers (radial, echo, mirror, scatter) that multiply
// it into copies; a "monad" is a reusable symbol that instance nodes reference,
// so editing the monad once updates every place it is used.

/** 2D affine matrix [a, b, c, d, e, f], same convention as SVG `matrix()`. */
export type Mat = [number, number, number, number, number, number];

export interface Pt {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// Geometry

/** One anchor of a Bezier path. Handles are RELATIVE to the anchor (paper.js
 *  convention): (0,0) handles mean a sharp corner. */
export interface Seg {
  x: number;
  y: number;
  ix: number;
  iy: number;
  ox: number;
  oy: number;
}

export interface Subpath {
  closed: boolean;
  segs: Seg[];
}

// ---------------------------------------------------------------------------
// Paint

export interface GradientStop {
  offset: number; // 0..1
  color: string; // #rrggbb
  opacity: number; // 0..1
}

/**
 * Gradients default to objectBoundingBox units so a gradient follows its shape
 * through edits. Imported gradients keep userSpaceOnUse coordinates plus their
 * gradientTransform, which is what Illustrator/cairo emit.
 */
export interface LinearGradient {
  kind: "linear";
  stops: GradientStop[];
  units: "box" | "user";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  transform?: Mat;
}

export interface RadialGradient {
  kind: "radial";
  stops: GradientStop[];
  units: "box" | "user";
  cx: number;
  cy: number;
  r: number;
  fx?: number;
  fy?: number;
  transform?: Mat;
}

export type Paint = { kind: "none" } | { kind: "solid"; color: string } | LinearGradient | RadialGradient;

export interface Style {
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
  /** Opacity of the fill/stroke paint, not the node. */
  fillOpacity: number;
  strokeOpacity: number;
  fillRule: "nonzero" | "evenodd";
  lineCap: "butt" | "round" | "square";
  lineJoin: "miter" | "round" | "bevel";
}

// ---------------------------------------------------------------------------
// Modifiers: each maps a list of copies to a new list. Order matters:
// [Echo, Radial] is a ring of echo stacks; [Radial, Echo] echoes the whole ring.

export interface RadialModifier {
  id: string;
  kind: "radial";
  enabled: boolean;
  count: number;
  /** Ring center in the node's parent space. */
  center: Pt;
  /** Extra distance pushed out along the spoke (negative pulls inward). */
  radius: number;
  /** Rotates the whole ring, degrees. */
  angle: number;
  /** Copies turn with the circle (true) or keep the source's orientation. */
  rotateCopies: boolean;
  /** Kaleidoscope: every other copy is mirrored across its spoke. */
  mirror: boolean;
  /** Flip the paint order, which flips which copy laps over which. */
  reverseOverlap: boolean;
  /** Fraction of the full circle to fill (1 = 360°). Less makes a fan. */
  sweep: number;
}

export interface EchoModifier {
  id: string;
  kind: "echo";
  enabled: boolean;
  /** Total copies including the original. */
  count: number;
  /** Offset per step, in the node's local space. */
  dx: number;
  dy: number;
  /** Multiplicative scale per step (0.95 = each step 5% smaller). */
  scale: number;
  /** Rotation per step, degrees, about the source's center. */
  rotate: number;
  /** Multiplier on every per-step amount (offset, scale, turn): lower packs the
   *  copies closer along the same trail. Missing in older docs, read as 1. */
  spacing?: number;
  /** When on, changing the copy count rescales spacing so the trail keeps its
   *  length: more copies fill in denser instead of reaching farther. */
  lockLength?: boolean;
  /** Optional color the last copy blends to; intermediate copies interpolate. */
  colorTo: string | null;
  /** How much of the color shift to apply at the last copy (0..1). */
  colorAmount: number;
  /** Opacity multiplier at the last copy. */
  opacityTo: number;
  /** true: the original sits on top of its echoes. */
  originalOnTop: boolean;
}

export interface MirrorModifier {
  id: string;
  kind: "mirror";
  enabled: boolean;
  /** A point on the mirror line, parent space. */
  origin: Pt;
  /** Angle of the mirror line, degrees (90 = vertical line, mirrors left/right). */
  angle: number;
}

export interface ScatterModifier {
  id: string;
  kind: "scatter";
  enabled: boolean;
  count: number;
  seed: number;
  center: Pt;
  /** Copies land between innerRadius and outerRadius from the center. */
  innerRadius: number;
  outerRadius: number;
  scaleMin: number;
  scaleMax: number;
  /** Random rotation range, degrees (0 = upright, 360 = any). */
  rotateRange: number;
  /** Keep the original copy in place. */
  keepOriginal: boolean;
}

export type Modifier = RadialModifier | EchoModifier | MirrorModifier | ScatterModifier;
export type ModifierKind = Modifier["kind"];

// ---------------------------------------------------------------------------
// Motion: looping animation drivers, realized as CSS keyframes so the live
// preview and the exported animated SVG share one code path.

export interface Motion {
  /** Whole node turns around its pivot (the radial center if it has one). Degrees per second. */
  spin: number;
  /** Every copy turns around its own center. Degrees per second. */
  copySpin: number;
  /** Copies drift outward from the center and back. */
  radiate: { amount: number; period: number };
  /** Copies grow and shrink. amount = extra scale at the peak (0.2 = 20%). */
  pulse: { amount: number; period: number };
  /** Spread the copy-level effects around the ring as a travelling wave. */
  stagger: boolean;
  /** Animates the node's Echo stacks. Missing in older docs. */
  echo?: EchoMotion;
}

/** Echo settings that change over one loop. Everything returns to rest at the
 *  end of the loop, so playback (and exported SVGs) loop seamlessly. */
export interface EchoMotion {
  /** Loop length, seconds. */
  period: number;
  /** How the trail's direction (Offset X/Y) moves: swing back and forth across
   *  `arc` degrees, or turn a full circle each loop. */
  orbit: "off" | "swing" | "cw" | "ccw";
  arc: number;
  /** Each value glides from the echo's own setting to this one and back. null = still. */
  scaleTo: number | null;
  rotateTo: number | null;
  spacingTo: number | null;
}

// ---------------------------------------------------------------------------
// Nodes

interface NodeBase {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** Placement in the parent's space. */
  transform: Mat;
  opacity: number;
  modifiers: Modifier[];
  motion?: Motion;
  /** Optional clip in the node's local space (imports use this a lot). */
  clip?: Subpath[];
}

export interface PathNode extends NodeBase {
  type: "path";
  paths: Subpath[];
  style: Style;
}

export interface GroupNode extends NodeBase {
  type: "group";
  children: SceneNode[];
}

export interface InstanceNode extends NodeBase {
  type: "instance";
  monadId: string;
}

/** Imported markup we can display but not edit (images, masks, filters, text).
 *  Always sanitized before storage and again on load. */
export interface RawNode extends NodeBase {
  type: "raw";
  markup: string;
  /** Approximate local bounds, for selection before the DOM is measured. */
  box: { x: number; y: number; w: number; h: number };
}

export type SceneNode = PathNode | GroupNode | InstanceNode | RawNode;
export type NodeType = SceneNode["type"];

/** A reusable motif. Its content lives in its own little tree. */
export interface Monad {
  id: string;
  name: string;
  children: SceneNode[];
  createdAt: number;
  /** Name of the bundled starter motif it came from, so placing the motif again reuses it. */
  starter?: string;
}

export interface Doc {
  version: 2;
  name: string;
  width: number;
  height: number;
  background: string | null;
  children: SceneNode[];
  monads: Monad[];
}

/** Where the editor is focused: the main canvas, or inside one monad. */
export type EditScope = { kind: "doc" } | { kind: "monad"; monadId: string };

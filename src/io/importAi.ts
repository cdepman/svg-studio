// Reads Illustrator's own copy of the artwork out of an .ai file and turns it
// into studio nodes: layers and groups stay groups, and a Radial Repeat comes
// in as ONE motif with a live Radial modifier instead of N stamped copies.
//
// The private data (see aiFile.ts) is a PostScript-flavoured text, one
// operator per line with its operands in front:
//
//   %AI5_BeginLayer / Lb / (name) Ln ... LB      a layer
//   u ... U                                      a group
//   q ... Q                                      a clip group (the path marked W clips)
//   *u ... *U                                    a compound path
//   x y m, x y L, x1 y1 x2 y2 x3 y3 c ...        path geometry (y points up)
//   f F s S b B n N                              paint the path (lowercase closes it)
//   c m y k r g b Xa / XA                        fill / stroke color
//   Bb ... (name) ... Bg, a b c d tx ty Bm ... BB   gradient fill
//   blend opacity ... Xy                         transparency
//   /RadialRepeatObject : ... X= art X+ ... ;    a live radial repeat
//
// Anything Illustrator-only (meshes, effects, brushes, text, images) is
// skipped and counted in `unsupported`, so callers can decide whether the
// result is faithful enough or the flattened PDF conversion should be used.
import type { Doc, EchoModifier, GradientStop, GroupNode, Mat, MirrorModifier, Paint, PathNode, RadialModifier, SceneNode, Seg, Style, Subpath } from "../model/types";
import type { ImportResult } from "./importSvg";
import { IDENTITY, apply, applyVec, invert, multiply, rotate, rotateAbout, scale, translate } from "../model/matrix";
import { type Box, pathsBounds, transformPaths, unionBox } from "../model/pathGeom";
import { mix, toHex } from "../model/color";
import { uid } from "../model/ids";
import { nodeBounds } from "../model/bounds";
import { aiPrivateData } from "./aiFile";
import { colorName } from "./autoGroup";

export interface AiImportResult extends ImportResult {
  /** Illustrator features found in the file that the studio cannot show, with how often. */
  unsupported: Record<string, number>;
  /** Live repeats recovered as modifiers. */
  repeats: number;
  /** Every artboard in the file; `nodes` holds the art of the one asked for. */
  artboards: { name: string; width: number; height: number }[];
  artboard: number;
}

export interface AiImportOptions {
  /** Which artboard to import (0 = the first, which is also page 1 of the PDF half). */
  artboard?: number;
  /** Collects operators the importer ignored, for development. */
  debug?: { ops: Record<string, number> };
}

interface GradientDef {
  type: "linear" | "radial";
  stops: GradientStop[];
}

interface GState {
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
  cap: Style["lineCap"];
  join: Style["lineJoin"];
  evenOdd: boolean;
  opacity: number;
  hidden: boolean;
  dashed: boolean;
}

type Frame =
  | { kind: "root" | "layer" | "group" | "clip"; node: GroupNode; clip: Subpath[] }
  | { kind: "compound"; paths: Subpath[]; style: Style | null; opacity: number; hidden: boolean; clipOnly: boolean }
  | { kind: "repeat"; type: string; node: GroupNode; clip: Subpath[]; params: Record<string, number>; hidden: boolean };

const NONE: Paint = { kind: "none" };

function cmykHex(c: number, m: number, y: number, k: number): string {
  return toHex(255 * (1 - c) * (1 - k), 255 * (1 - m) * (1 - k), 255 * (1 - y) * (1 - k));
}

/** Split one line into operands: numbers, (strings), [arrays], /names and words. */
function tokenize(line: string): (number | string | number[])[] {
  const out: (number | string | number[])[] = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    const ch = line.charCodeAt(i);
    if (ch === 32 || ch === 9) {
      i++;
    } else if (ch === 40) {
      // (string) with \( \) \\ escapes; keep the parens off but mark it with a leading "(" so it cannot be mistaken for an operator.
      let depth = 1;
      let s = "(";
      i++;
      while (i < n && depth > 0) {
        const c = line[i];
        if (c === "\\" && i + 1 < n) {
          s += line[i + 1];
          i += 2;
          continue;
        }
        if (c === "(") depth++;
        else if (c === ")") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
        s += c;
        i++;
      }
      out.push(s);
    } else if (ch === 91) {
      const end = line.indexOf("]", i);
      const body = line.slice(i + 1, end === -1 ? n : end).trim();
      out.push(body ? body.split(/\s+/).map(Number) : []);
      i = end === -1 ? n : end + 1;
    } else {
      let j = i;
      while (j < n && line.charCodeAt(j) !== 32 && line.charCodeAt(j) !== 9 && line.charCodeAt(j) !== 40 && line.charCodeAt(j) !== 91) j++;
      if (j === i) j = i + 1;
      const word = line.slice(i, j);
      const c0 = word.charCodeAt(0);
      if ((c0 >= 48 && c0 <= 57) || c0 === 45 || c0 === 46 || c0 === 43) {
        const v = Number(word);
        out.push(Number.isFinite(v) ? v : word);
      } else out.push(word);
      i = j;
    }
  }
  return out;
}

/** Illustrator's ramp "midpoint" moves the 50% mix off-centre; SVG has no such thing, so add a stop there. */
function withMidpoints(raw: { color: string; opacity: number; mid: number; ramp: number }[]): GradientStop[] {
  const sorted = [...raw].sort((a, b) => a.ramp - b.ramp);
  const out: GradientStop[] = [];
  sorted.forEach((s, i) => {
    out.push({ offset: Math.max(0, Math.min(1, s.ramp / 100)), color: s.color, opacity: s.opacity });
    const next = sorted[i + 1];
    if (next && Math.abs(s.mid - 50) > 0.5 && next.ramp > s.ramp) {
      out.push({
        offset: Math.max(0, Math.min(1, (s.ramp + ((next.ramp - s.ramp) * s.mid) / 100) / 100)),
        color: mix(s.color, next.color, 0.5),
        opacity: (s.opacity + next.opacity) / 2,
      });
    }
  });
  return out;
}

function stopFrom(toks: (number | string | number[])[]): { color: string; opacity: number; mid: number; ramp: number } | null {
  const nums = toks.filter((t): t is number => typeof t === "number");
  const hasName = toks.some((t) => typeof t === "string" && t.startsWith("("));
  if (nums.length < 4) return null;
  const ramp = nums[nums.length - 1];
  const mid = nums[nums.length - 2];
  let color: string;
  let opacity = 1;
  if (hasName) {
    // Spot/global color: c m y k [r g b] (name) tint ...
    const firstName = toks.findIndex((t) => typeof t === "string" && t.startsWith("("));
    const lead = toks.slice(0, firstName).filter((t): t is number => typeof t === "number");
    color = lead.length >= 7 ? toHex(lead[4] * 255, lead[5] * 255, lead[6] * 255) : lead.length >= 4 ? cmykHex(lead[0], lead[1], lead[2], lead[3]) : "#000000";
    const tint = toks[firstName + 1];
    if (typeof tint === "number" && tint > 0) color = mix(color, "#ffffff", Math.min(1, tint));
  } else if (nums.length >= 12) {
    color = toHex(nums[4] * 255, nums[5] * 255, nums[6] * 255);
    opacity = Math.max(0, Math.min(1, nums[8]));
  } else if (nums.length >= 10) color = toHex(nums[4] * 255, nums[5] * 255, nums[6] * 255);
  else if (nums.length >= 7) color = cmykHex(nums[0], nums[1], nums[2], nums[3]);
  else color = toHex(nums[0] * 255, nums[0] * 255, nums[0] * 255);
  return { color, opacity, mid, ramp };
}

function closeSubpath(sp: Subpath): void {
  sp.closed = true;
  const s = sp.segs;
  if (s.length > 1) {
    const a = s[0];
    const z = s[s.length - 1];
    if (Math.abs(a.x - z.x) < 1e-6 && Math.abs(a.y - z.y) < 1e-6) {
      a.ix = z.ix;
      a.iy = z.iy;
      s.pop();
    }
  }
}

function paintName(p: Paint): string | null {
  if (p.kind === "solid") return colorName(p.color);
  if (p.kind === "linear" || p.kind === "radial") return `${colorName(p.stops[Math.floor(p.stops.length / 2)]?.color ?? "#888888")} gradient`;
  return null;
}

function pathName(style: Style): string {
  const f = paintName(style.fill);
  if (f) return `${f} shape`;
  const s = paintName(style.stroke);
  return s ? `${s} line` : "Path";
}

/** Exact bounds of a node's outlines after a matrix (box-of-a-turned-box is far too loose for a turned grid). */
function tightBounds(n: SceneNode, m: Mat): Box | null {
  const t = multiply(m, n.transform);
  if (n.type === "path") {
    const b = pathsBounds(transformPaths(t, n.paths));
    if (!b || n.style.stroke.kind === "none") return b;
    const h = (n.style.strokeWidth * Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2]))) / 2;
    return { x: b.x - h, y: b.y - h, w: b.w + 2 * h, h: b.h + 2 * h };
  }
  if (n.type !== "group") return null;
  let out: Box | null = null;
  for (const c of n.children) if (c.visible) out = unionBox(out, tightBounds(c, t));
  return out;
}

/** Illustrator writes 15 digits; a ten-thousandth of a point is plenty and makes files a third the size. */
function tidyNumbers(nodes: SceneNode[]) {
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  const subs = (list: Subpath[]) => {
    for (const sp of list) for (const g of sp.segs) (g.x = r(g.x)), (g.y = r(g.y)), (g.ix = r(g.ix)), (g.iy = r(g.iy)), (g.ox = r(g.ox)), (g.oy = r(g.oy));
  };
  for (const n of nodes) {
    if (n.clip) subs(n.clip);
    if (n.type === "path") subs(n.paths);
    else if (n.type === "group") tidyNumbers(n.children);
  }
}

function group(name: string): GroupNode {
  return { id: uid(), type: "group", name, visible: true, locked: false, transform: IDENTITY, opacity: 1, modifiers: [], children: [] };
}

/** Collapse wrapper groups that add nothing: a group whose only child is a group or path. */
function unwrap(n: SceneNode): SceneNode {
  let cur = n;
  while (cur.type === "group" && cur.children.length === 1 && !cur.clip && cur.modifiers.length === 0 && cur.opacity === 1 && cur.visible) {
    const only = cur.children[0];
    if (!only.visible) break;
    cur = only;
  }
  return cur;
}

function describe(children: SceneNode[]): string {
  const first = children.find((c) => c.type === "path") as PathNode | undefined;
  if (children.length === 1 && first) return pathName(first.style).replace(/ (shape|line)$/, "");
  return "";
}

export function importAiData(data: Uint8Array, opts: AiImportOptions = {}): AiImportResult {
  const debug = opts.debug;
  const unsupported: Record<string, number> = {};
  const note = (k: string) => {
    unsupported[k] = (unsupported[k] ?? 0) + 1;
  };
  const stats = { paths: 0, raw: 0, gradients: 0 };
  let repeats = 0;

  // Artboard: left bottom right top, y up. Studio space is y down from the top-left corner.
  let left = 0;
  let top = 0;
  let width = 1000;
  let height = 1000;
  let flip: Mat = [1, 0, 0, -1, 0, 0];
  const setArtboard = (l: number, b: number, r: number, t: number) => {
    if (!(r > l) || !(t > b)) return;
    left = l;
    top = t;
    width = r - l;
    height = t - b;
    flip = [1, 0, 0, -1, -left, top];
  };
  const X = (x: number) => x - left;
  const Y = (y: number) => top - y;

  const boards: { name: string; l: number; t: number; r: number; b: number }[] = [];
  let boardPt: [number, number] | null = null;
  let crop: [number, number, number, number] | null = null;
  const layers = new Set<SceneNode>();

  const gradients = new Map<string, GradientDef>();
  const styleOpacity = new Map<string, number>();

  const g: GState = { fill: { kind: "solid", color: "#000000" }, stroke: NONE, strokeWidth: 1, cap: "butt", join: "miter", evenOdd: false, opacity: 1, hidden: false, dashed: false };
  const root: Frame = { kind: "root", node: group("root"), clip: [] };
  const stack: Frame[] = [root];
  let sub: Subpath[] = []; // the path being drawn
  let cur: Seg | null = null;
  let clipMark = false; // W seen: the path being drawn is a clip
  let lastNode: SceneNode | null = null;
  // Gradient instance between Bb and BB.
  let gradName: string | null = null;
  let savedFill: Paint | null = null;
  let skipDepth = 0; // inside %AI17_Alternate_Content
  let versionDepth = 0;
  let inSetup = true;
  let gradBlock: { name: string; type: "linear" | "radial"; a: ReturnType<typeof stopFrom>[]; b: ReturnType<typeof stopFrom>[] } | null = null;
  let styleName: string | null = null;
  let rasterSkip = false;

  const container = (): { node: GroupNode; clip: Subpath[] } | null => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const f = stack[i];
      if (f.kind !== "compound") return f;
    }
    return null;
  };
  const add = (n: SceneNode) => {
    container()!.node.children.push(n);
    lastNode = n;
  };

  const gradientPaint = (name: string, M: Mat): Paint => {
    const def = gradients.get(name);
    if (!def || def.stops.length === 0) return { kind: "solid", color: "#888888" };
    // A linear gradient squashed flat along its own direction is a hard edge: first color one side, last color the other.
    if (def.type === "linear" && Math.hypot(M[0], M[1]) < 1e-9 && Math.hypot(M[2], M[3]) > 1e-9) {
      const k = Math.hypot(M[2], M[3]);
      let px = -M[3] / k;
      let py = M[2] / k;
      if (px < 0 || (px === 0 && py < 0)) (px = -px), (py = -py);
      const a = apply(flip, { x: M[4] - px, y: M[5] - py });
      const b = apply(flip, { x: M[4] + px, y: M[5] + py });
      const first = def.stops[0];
      const last = def.stops[def.stops.length - 1];
      stats.gradients++;
      return { kind: "linear", units: "user", x1: a.x, y1: a.y, x2: b.x, y2: b.y, stops: [{ ...first, offset: 0 }, { ...first, offset: 0.5 }, { ...last, offset: 0.5 }, { ...last, offset: 1 }] };
    }
    // A gradient squashed to nothing shows only its last color.
    if (Math.abs(M[0] * M[3] - M[1] * M[2]) < 1e-9 && (def.type === "radial" || Math.hypot(M[0], M[1]) < 1e-9)) return { kind: "solid", color: def.stops[def.stops.length - 1].color };
    stats.gradients++;
    const T = multiply(flip, M);
    if (def.type === "linear") return { kind: "linear", units: "user", x1: 0, y1: 0, x2: 1, y2: 0, stops: def.stops, transform: T };
    return { kind: "radial", units: "user", cx: 0, cy: 0, r: 1, stops: def.stops, transform: T };
  };

  const styleNow = (fillOn: boolean, strokeOn: boolean): Style => ({
    fill: fillOn ? g.fill : NONE,
    stroke: strokeOn ? g.stroke : NONE,
    strokeWidth: g.strokeWidth,
    fillOpacity: 1,
    strokeOpacity: 1,
    fillRule: g.evenOdd ? "evenodd" : "nonzero",
    lineCap: g.cap,
    lineJoin: g.join,
  });

  const paint = (op: string) => {
    const paths = sub;
    sub = [];
    cur = null;
    const isClip = clipMark;
    clipMark = false;
    if (paths.length === 0) return;
    if (op === "f" || op === "s" || op === "b" || op === "n") closeSubpath(paths[paths.length - 1]);
    const fillOn = op === "f" || op === "F" || op === "b" || op === "B";
    const strokeOn = op === "s" || op === "S" || op === "b" || op === "B";
    const top = stack[stack.length - 1];
    if (top.kind === "compound") {
      top.paths.push(...paths);
      if (isClip) top.clipOnly = true;
      // The whole compound path is painted one way. A gradient is only written out on the last piece, so the last piece wins.
      if (fillOn || strokeOn) {
        top.style = styleNow(fillOn, strokeOn);
        top.opacity = g.opacity;
      }
      return;
    }
    if (isClip) {
      const c = container()!;
      // Filled paths (f, F, b, B) are closed implicitly when they clip.
      for (const p of paths) p.closed = true;
      c.clip.push(...paths);
    }
    if (!fillOn && !strokeOn) return;
    if (strokeOn && g.dashed) note("dashed stroke");
    const style = styleNow(fillOn, strokeOn);
    stats.paths++;
    add({ id: uid(), type: "path", name: pathName(style), visible: !g.hidden, locked: false, transform: IDENTITY, opacity: g.opacity, modifiers: [], paths, style });
  };

  const closeContainer = (kind: "group" | "clip" | "layer") => {
    const top = stack[stack.length - 1];
    if (top.kind === "compound" || top.kind === "root" || top.kind === "repeat") return;
    if (top.kind !== kind && !(kind === "group" && top.kind === "clip") && !(kind === "clip" && top.kind === "group")) {
      // Unbalanced input: close whatever is open rather than lose the art.
    }
    stack.pop();
    const node = top.node;
    if (top.clip.length) node.clip = top.clip;
    if (node.children.length === 0) return;
    add(node);
  };

  // Illustrator lays the copies out clockwise from a start angle (by default the
  // point opposite the motif) and paints them in that order, so the copy at the
  // start is at the bottom of the pile. The art in the file is one of those
  // copies. The studio paints from its source clockwise, so the source becomes
  // the copy at the start: the art turned back by however many steps it sits
  // from there. `step` arrives after the repeat itself and is smaller than a
  // full turn / count when the ring has copies removed.
  let inCompoundGroups = 0;
  let lastRadial: { target: SceneNode; mod: RadialModifier; p: Record<string, number>; base: Mat } | null = null;
  const placeRadial = (step: number) => {
    if (!lastRadial) return;
    const { target, mod, p, base } = lastRadial;
    const deg = 180 / Math.PI;
    const stepDeg = step * deg;
    if (!(stepDeg > 0)) return;
    // Angles here are Illustrator's (y up, counter-clockwise). The art sits at 90° minus the ring's
    // rotation, then moved by the "master art to instance" matrix, which is a turn about the center.
    const start = (p.RadialRepeatStartAngle ?? (Math.PI * 3) / 2) * deg;
    const turn = Math.atan2(p.RepeatMoveMasterArtToInstanceMatrixFactorB ?? 0, p.RepeatMoveMasterArtToInstanceMatrixFactorA ?? 1) * deg;
    const rot = (p.RadialRepeatRotationAngle ?? 0) * deg;
    const norm = (v: number) => ((v % 360) + 360) % 360;
    const ccw = p.RadialRepeatClockwiseArc === 0;
    // Where the stored art sits. The ring always passes through the start angle, so art that is
    // stored between two places on the ring is first turned onto the nearest one.
    const at = (ccw ? 270 : 90) - rot + turn;
    if (ccw) {
      // Counter-clockwise ring: copies at start + j·step. The studio steps clockwise, so begin at the far end.
      const q = norm(at - start) / stepDeg;
      const k = Math.round(q);
      const delta = (k - q) * stepDeg + (mod.count - 1 - k) * stepDeg;
      target.transform = Math.abs(delta) > 1e-6 ? multiply(rotateAbout(-delta, mod.center), base) : base;
      mod.reverseOverlap = !p.RadialRepeatReverseOverlap;
    } else {
      const q = norm(start - at) / stepDeg;
      const k = Math.round(q);
      const delta = (q - k) * stepDeg + k * stepDeg;
      target.transform = Math.abs(delta) > 1e-6 ? multiply(rotateAbout(-delta, mod.center), base) : base;
      mod.reverseOverlap = !!p.RadialRepeatReverseOverlap;
    }
    mod.sweep = mod.count * stepDeg >= 359.9 ? 1 : ((mod.count - 1) * stepDeg) / 360;
  };

  const finishRepeat = (f: Extract<Frame, { kind: "repeat" }>) => {
    const p = f.params;
    let art: SceneNode = f.node;
    art = unwrap(art);
    if (art.type === "group" && art.children.length === 0) return;
    if (f.type === "RadialRepeatObject") {
      const count = Math.max(1, Math.round(p.RadialRepeatNumberOfArts ?? 1));
      const cx = p.RadialRepeatRadialCenterX;
      const cy = p.RadialRepeatRadialCenterY;
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
        note("radial repeat without a center");
        add(art);
        return;
      }
      const mod: RadialModifier = {
        id: uid("m"),
        kind: "radial",
        enabled: true,
        count,
        center: { x: X(cx), y: Y(cy) },
        radius: 0,
        angle: 0,
        rotateCopies: true,
        mirror: false,
        reverseOverlap: !!p.RadialRepeatReverseOverlap,
        sweep: 1,
      };
      const d = describe(art.type === "group" ? art.children : [art]);
      const node: SceneNode = art.modifiers.length || art.type === "path" ? art : art;
      // Keep the motif editable as its own layer; the ring is a modifier on it.
      const target: SceneNode = node.modifiers.length ? { ...group("Repeat"), children: [node] } : node;
      target.modifiers = [mod];
      lastRadial = { target, mod, p, base: target.transform };
      placeRadial((Math.PI * 2) / count);
      if (f.hidden) target.visible = false;
      target.name = `Radial repeat ×${count}${d ? ` (${d.toLowerCase()})` : ""}`;
      repeats++;
      add(target);
      return;
    }
    if (f.type === "SymmetryRepeatObject" && Number.isFinite(p.SymmetryAxisCenterX) && Number.isFinite(p.SymmetryAxisCenterY)) {
      // Mirror repeat: the art is one half (already clipped at the axis); the other half is its reflection.
      const lineDeg = -((p.SymmetryRepeatAxisRotationAngle ?? Math.PI / 2) * 180) / Math.PI;
      const mod: MirrorModifier = { id: uid("m"), kind: "mirror", enabled: true, origin: { x: X(p.SymmetryAxisCenterX), y: Y(p.SymmetryAxisCenterY) }, angle: ((lineDeg % 180) + 180) % 180 };
      const target: SceneNode = art.modifiers.length ? { ...group("Repeat"), children: [art] } : art;
      target.modifiers = [mod];
      target.name = "Mirror repeat";
      if (f.hidden) target.visible = false;
      repeats++;
      add(target);
      return;
    }
    if (f.type === "GridRepeatObject" && p.GridRepeatNumberOfColumns >= 1 && p.GridRepeatNumberOfRows >= 1) {
      // Grid repeat: a tile stepped across and down, the whole thing clipped to the grid's frame.
      // The studio has no grid, but two echoes (one along, one down) make the same thing.
      if (p.GridRepeatRowFlipType || p.GridRepeatColumnFlipType || p.GridRepeatShiftType) note("grid repeat with flips or offsets");
      const frame = art.type === "group" && art.clip ? art : null;
      const inner = frame ? frame.children : [art];
      const tile: SceneNode = inner.length === 1 && inner[0].modifiers.length === 0 ? inner[0] : { ...group("Tile"), children: inner };
      // The grid may be turned: its matrix (y up in the file, so flipped here) gives the directions of "along" and "down".
      const L: Mat = [p.GridRepeatTransformMatrixFactorA ?? 1, -(p.GridRepeatTransformMatrixFactorB ?? 0), -(p.GridRepeatTransformMatrixFactorC ?? 0), p.GridRepeatTransformMatrixFactorD ?? 1, 0, 0];
      const det = L[0] * L[3] - L[1] * L[2];
      const bb = Math.abs(det) > 1e-9 ? tightBounds(tile, invert(L)) : null;
      if (bb) {
        const echo = (count: number, along: number, down: number): EchoModifier => {
          const v = applyVec(L, { x: along, y: down });
          return { id: uid("m"), kind: "echo", enabled: true, count, dx: v.x, dy: v.y, scale: 1, rotate: 0, colorTo: null, colorAmount: 0, opacityTo: 1, originalOnTop: false };
        };
        const across = echo(Math.round(p.GridRepeatNumberOfColumns), bb.w + (p.GridRepeatHorizontalSpacing ?? 0), 0);
        const down = echo(Math.round(p.GridRepeatNumberOfRows), 0, bb.h + (p.GridRepeatVerticalSpacing ?? 0));
        // The art in the file is not always the first tile: move it back to row 1, column 1.
        const col = Math.max(1, Math.round(p.GridRepeatMasterOrientationColumnNumber ?? 1)) - 1;
        const row = Math.max(1, Math.round(p.GridRepeatMasterOrientationRowNumber ?? 1)) - 1;
        if (col || row) tile.transform = multiply(translate(-col * across.dx - row * down.dx, -col * across.dy - row * down.dy), tile.transform);
        tile.modifiers = [across, down];
        tile.name = `Grid repeat ${Math.round(p.GridRepeatNumberOfColumns)}×${Math.round(p.GridRepeatNumberOfRows)}`;
        const out: SceneNode = frame ? { ...frame, name: "Grid frame", children: [tile] } : tile;
        if (f.hidden) out.visible = false;
        repeats++;
        add(out);
        return;
      }
    }
    note(f.type);
    if (f.hidden) art.visible = false;
    add(art);
  };

  // --- line loop -----------------------------------------------------------
  const n = data.length;
  let pos = 0;
  const lineStr = (a: number, b: number): string => {
    let s = "";
    for (let i = a; i < b; i += 4096) s += String.fromCharCode.apply(null, data.subarray(i, Math.min(b, i + 4096)) as unknown as number[]);
    return s;
  };

  while (pos < n) {
    let end = pos;
    while (end < n && data[end] !== 13 && data[end] !== 10) end++;
    const a = pos;
    const b = end;
    pos = end + 1;
    if (b === a) continue;
    const c0 = data[a];

    if (c0 === 37 /* % */) {
      const c1 = data[a + 1];
      // Only directives matter; skip the (often huge) data lines without decoding them.
      if (c1 !== 65 /* A */ && c1 !== 95 /* _ */ && c1 !== 37 /* % */) continue;
      if (b - a > 400 && c1 !== 65) continue;
      const line = lineStr(a, Math.min(b, a + 400));
      if (c1 === 65) {
        if (line.startsWith("%AI17_Begin_Content")) {
          if (skipDepth > 0) skipDepth++;
          else versionDepth++;
        } else if (line.startsWith("%AI17_Alternate_Content")) {
          if (skipDepth === 0) skipDepth = 1;
        } else if (line.startsWith("%AI17_End_Versioned_Content")) {
          if (skipDepth > 0) skipDepth--;
          if (skipDepth === 0 && versionDepth > 0) versionDepth--;
        } else if (skipDepth > 0) {
          continue;
        } else if (line.startsWith("%AI3_Cropmarks:")) {
          const v = line.slice(15).trim().split(/\s+/).map(Number);
          if (v.length === 4 && v.every(Number.isFinite)) crop = [v[0], v[1], v[2], v[3]];
        } else if (line.startsWith("%AI5_BeginGradient")) {
          gradBlock = { name: "", type: "linear", a: [], b: [] };
        } else if (line.startsWith("%AI5_EndGradient")) {
          if (gradBlock) {
            const raw = (gradBlock.a.length ? gradBlock.a : gradBlock.b).filter((s): s is NonNullable<typeof s> => !!s);
            gradients.set(gradBlock.name, { type: gradBlock.type, stops: withMidpoints(raw) });
          }
          gradBlock = null;
        } else if (line.startsWith("%AI5_BeginRaster")) {
          rasterSkip = true;
          note("image");
        } else if (line.startsWith("%AI5_EndRaster")) {
          rasterSkip = false;
        } else if (line.startsWith("%AI5_BeginLayer")) {
          // The Lb line that follows opens it.
        }
        continue;
      }
      if (c1 === 37 && line.startsWith("%%BeginData:")) {
        // Raw image bytes follow; they are not lines, so step over them whole.
        const count = parseInt(line.slice(12), 10);
        if (count > 0) pos = Math.min(n, pos + count);
        continue;
      }
      if (skipDepth > 0) continue;
      if (c1 === 37) {
        if (line.startsWith("%%EndSetup")) {
          inSetup = false;
          // Artboard 1 is page 1 of the PDF half; the crop marks are only the artboard that was active on save.
          const bd = boards[Math.max(0, Math.min(boards.length - 1, opts.artboard ?? 0))];
          if (bd) setArtboard(bd.l, bd.b, bd.r, bd.t);
          else if (crop) setArtboard(crop[0], crop[1], crop[2], crop[3]);
        }
        continue;
      }
      // %_ lines: gradient stops in the setup, art dictionaries in the body.
      if (gradBlock) {
        const body = line.slice(2);
        if (/ B[sS]$/.test(body)) gradBlock.b.push(stopFrom(tokenize(body.slice(0, -3))));
        continue;
      }
      if (inSetup) {
        // Artboards: "%_x y /RealPointRelToROrigin" then "%_ (PositionPoint1) ," (top-left) or 2 (bottom-right).
        const pt = /^%_(-?[\d.eE+-]+) (-?[\d.eE+-]+) \/RealPointRelToROrigin/.exec(line);
        if (pt) boardPt = [Number(pt[1]), Number(pt[2])];
        else if (boardPt && line.startsWith("%_ (PositionPoint1)")) boards.push({ name: "", l: boardPt[0], t: boardPt[1], r: boardPt[0], b: boardPt[1] });
        else if (boardPt && line.startsWith("%_ (PositionPoint2)") && boards.length) {
          const bd = boards[boards.length - 1];
          bd.r = boardPt[0];
          bd.b = boardPt[1];
        } else if (boards.length && !boards[boards.length - 1].name) {
          const nm = /^%_\((.*)\) \/UnicodeString \(Name\) ,/.exec(line);
          if (nm) boards[boards.length - 1].name = nm[1];
        }
        continue;
      }
      const m = /^%_(-?[\d.eE+-]+) \/(Real|Int|Bool) \(([A-Za-z ]+)\) ,/.exec(line);
      if (m) {
        if (m[3] === "Radial Repeat Step Angle Key") {
          placeRadial(Number(m[1]));
          lastRadial = null;
          continue;
        }
        for (let i = stack.length - 1; i >= 0; i--) {
          const f = stack[i];
          if (f.kind === "repeat") {
            if (!(m[3] in f.params)) f.params[m[3]] = Number(m[1]);
            break;
          }
        }
      }
      continue;
    }

    if (skipDepth > 0 || rasterSkip) continue;

    // Fast path for geometry, which is nearly all of a file.
    const last = data[b - 1];
    const pre = data[b - 2];
    if (!inSetup && pre === 32 && ((c0 >= 48 && c0 <= 57) || c0 === 45 || c0 === 46)) {
      if (last === 109 /* m */ || last === 108 /* l */ || last === 76 /* L */ || last === 99 /* c */ || last === 67 /* C */ || last === 118 /* v */ || last === 86 /* V */ || last === 121 /* y */ || last === 89 /* Y */) {
        const v = lineStr(a, b - 2).split(" ");
        if (last === 109) {
          cur = { x: X(+v[0]), y: Y(+v[1]), ix: 0, iy: 0, ox: 0, oy: 0 };
          sub.push({ closed: false, segs: [cur] });
          lastNode = null;
        } else if (cur) {
          let s: Seg;
          if (last === 108 || last === 76) s = { x: X(+v[0]), y: Y(+v[1]), ix: 0, iy: 0, ox: 0, oy: 0 };
          else if (last === 99 || last === 67) {
            const x3 = X(+v[4]);
            const y3 = Y(+v[5]);
            cur.ox = X(+v[0]) - cur.x;
            cur.oy = Y(+v[1]) - cur.y;
            s = { x: x3, y: y3, ix: X(+v[2]) - x3, iy: Y(+v[3]) - y3, ox: 0, oy: 0 };
          } else if (last === 118 || last === 86) {
            const x3 = X(+v[2]);
            const y3 = Y(+v[3]);
            s = { x: x3, y: y3, ix: X(+v[0]) - x3, iy: Y(+v[1]) - y3, ox: 0, oy: 0 };
          } else {
            cur.ox = X(+v[0]) - cur.x;
            cur.oy = Y(+v[1]) - cur.y;
            s = { x: X(+v[2]), y: Y(+v[3]), ix: 0, iy: 0, ox: 0, oy: 0 };
          }
          sub[sub.length - 1].segs.push(s);
          cur = s;
        }
        continue;
      }
    }

    if (b - a > 2000) continue;
    const line = lineStr(a, b);
    const toks = tokenize(line);
    if (toks.length === 0) continue;
    const opTok = toks[toks.length - 1];
    if (typeof opTok !== "string") continue;
    const op = opTok;
    const num = (i: number): number => (typeof toks[i] === "number" ? (toks[i] as number) : NaN);

    if (inSetup) {
      if (gradBlock) {
        if (op === "Bd" && typeof toks[0] === "string") {
          gradBlock.name = (toks[0] as string).slice(1);
          gradBlock.type = num(1) === 1 ? "radial" : "linear";
        } else if (op === "%_BS" || op === "%_Bs") gradBlock.a.push(stopFrom(toks.slice(0, -1)));
        continue;
      }
      // Graphic styles: remember each one's opacity so groups that use it can be dimmed.
      if (op === "," && toks[toks.length - 2] === "/Name" && typeof toks[0] === "string" && toks[0].startsWith("(")) styleName = (toks[0] as string).slice(1);
      else if (op === "Xy" && toks[0] === "/BlendStyle" && styleName && toks[1] === ":") {
        const o = num(3);
        if (Number.isFinite(o)) styleOpacity.set(styleName, o);
        if (num(2) !== 0) styleOpacity.set(`${styleName}\u0000blend`, 1);
      }
      continue;
    }

    switch (op) {
      case "f":
      case "F":
      case "s":
      case "S":
      case "b":
      case "B":
      case "n":
      case "N":
        paint(op);
        break;
      case "h":
        if (sub.length) closeSubpath(sub[sub.length - 1]);
        break;
      case "H":
        break;
      case "W":
        clipMark = true;
        break;
      case "Xa":
        if (toks.length >= 8) g.fill = { kind: "solid", color: toHex(num(4) * 255, num(5) * 255, num(6) * 255) };
        break;
      case "XA":
        if (toks.length >= 8) g.stroke = { kind: "solid", color: toHex(num(4) * 255, num(5) * 255, num(6) * 255) };
        break;
      case "k":
        g.fill = { kind: "solid", color: cmykHex(num(0), num(1), num(2), num(3)) };
        break;
      case "K":
        g.stroke = { kind: "solid", color: cmykHex(num(0), num(1), num(2), num(3)) };
        break;
      case "g":
        g.fill = { kind: "solid", color: toHex(num(0) * 255, num(0) * 255, num(0) * 255) };
        break;
      case "G":
        g.stroke = { kind: "solid", color: toHex(num(0) * 255, num(0) * 255, num(0) * 255) };
        break;
      case "Xx":
      case "XX":
      case "x":
      case "X": {
        // Spot / global color: c m y k [r g b] (name) tint [type].
        const si = toks.findIndex((t) => typeof t === "string" && t.startsWith("("));
        if (si >= 4) {
          let color = si >= 7 ? toHex(num(4) * 255, num(5) * 255, num(6) * 255) : cmykHex(num(0), num(1), num(2), num(3));
          const tint = num(si + 1);
          if (tint > 0) color = mix(color, "#ffffff", Math.min(1, tint));
          if (op === "Xx" || op === "x") g.fill = { kind: "solid", color };
          else g.stroke = { kind: "solid", color };
        }
        break;
      }
      case "w":
      case "J":
      case "j":
      case "M":
      case "d": {
        // Stroke settings often share a line: "0 J 0 j 1 w 10 M []0 d", or just "1 J 1 j 4.2 w".
        for (let i = 0; i + 1 < toks.length; i++) {
          const t = toks[i + 1];
          const v = toks[i];
          if (typeof v !== "number") continue;
          if (t === "J") g.cap = v === 1 ? "round" : v === 2 ? "square" : "butt";
          else if (t === "j") g.join = v === 1 ? "round" : v === 2 ? "bevel" : "miter";
          else if (t === "w") g.strokeWidth = v;
        }
        if (op === "d") {
          const arr = toks.find((t) => Array.isArray(t)) as number[] | undefined;
          g.dashed = !!arr && arr.length > 0;
        }
        break;
      }
      case "XR":
        g.evenOdd = num(0) === 1;
        break;
      case "Xy":
        if (toks.length === 6 || toks.length === 5) {
          if (num(0) !== 0) note("blend mode");
          g.opacity = Math.max(0, Math.min(1, num(1)));
        }
        break;
      case "Xw":
        g.hidden = num(0) === 1;
        break;
      case "Bb":
        savedFill = g.fill;
        gradName = null;
        break;
      case "Bg": {
        if (typeof toks[1] !== "string") break;
        gradName = (toks[1] as string).slice(1);
        const xo = num(2);
        const yo = num(3);
        const ang = num(4);
        const len = num(5);
        const M: Mat = [num(6), num(7), num(8), num(9), num(10), num(11)];
        g.fill = gradientPaint(gradName, multiply(multiply(multiply(M, translate(xo, yo)), rotate(ang)), scale(len)));
        break;
      }
      case "Bm":
        if (gradName && toks.length === 7) g.fill = gradientPaint(gradName, [num(0), num(1), num(2), num(3), num(4), num(5)]);
        break;
      case "Bh":
        if (num(3) !== 0) note("gradient highlight");
        break;
      case "BB":
        if (savedFill) g.fill = savedFill;
        savedFill = null;
        gradName = null;
        break;
      case "u": {
        // A group inside a compound path is only bookkeeping: its pieces are still the compound's pieces.
        if (stack[stack.length - 1].kind === "compound") {
          inCompoundGroups++;
          break;
        }
        const f: Frame = { kind: "group", node: group("Group"), clip: [] };
        f.node.visible = !g.hidden;
        stack.push(f);
        lastNode = null;
        break;
      }
      case "q": {
        const f: Frame = { kind: "clip", node: group("Clip group"), clip: [] };
        f.node.visible = !g.hidden;
        stack.push(f);
        lastNode = null;
        break;
      }
      case "U":
        if (inCompoundGroups > 0 && stack[stack.length - 1].kind === "compound") {
          inCompoundGroups--;
          break;
        }
        closeContainer("group");
        break;
      case "Q":
        closeContainer("clip");
        break;
      case "*u":
        stack.push({ kind: "compound", paths: [], style: null, opacity: 1, hidden: g.hidden, clipOnly: false });
        lastNode = null;
        break;
      case "*U": {
        const top = stack[stack.length - 1];
        if (top.kind !== "compound") break;
        stack.pop();
        if (top.clipOnly) {
          const c = container()!;
          for (const p of top.paths) p.closed = true;
          c.clip.push(...top.paths);
        }
        if (top.style && top.paths.length) {
          stats.paths++;
          add({ id: uid(), type: "path", name: pathName(top.style), visible: !top.hidden, locked: false, transform: IDENTITY, opacity: top.opacity, modifiers: [], paths: top.paths, style: top.style });
        }
        break;
      }
      case "Lb": {
        const f: Frame = { kind: "layer", node: group("Layer"), clip: [] };
        f.node.visible = num(0) !== 0;
        stack.push(f);
        break;
      }
      case "Ln": {
        const top = stack[stack.length - 1];
        if (top.kind === "layer" && typeof toks[0] === "string") top.node.name = (toks[0] as string).slice(1) || "Layer";
        break;
      }
      case "LB": {
        // Close anything left open inside the layer, then the layer.
        while (stack.length > 1 && stack[stack.length - 1].kind !== "layer") {
          const t = stack[stack.length - 1];
          if (t.kind === "compound") stack.pop();
          else if (t.kind === "repeat") {
            stack.pop();
            finishRepeat(t);
          } else closeContainer("group");
        }
        const open = stack[stack.length - 1] as Frame;
        if (open.kind === "layer") {
          stack.pop();
          layers.add(open.node);
          if (open.node.children.length) add(open.node);
        }
        break;
      }
      case "XW": {
        // Graphic style applied to the object just finished.
        const name = typeof toks[1] === "string" ? (toks[1] as string).slice(1) : "";
        const target = lastNode as SceneNode | null;
        if (name && target) {
          const o = styleOpacity.get(name);
          if (o !== undefined && o < 1 && target.type === "group") target.opacity = o;
          if (styleOpacity.has(`${name}\u0000blend`)) note("blend mode");
        }
        break;
      }
      case ":": {
        // " /RadialRepeatObject :" opens a live repeat; "/Art :" and friends are just structure.
        const name = toks[toks.length - 2];
        if (typeof name === "string" && /^\/\w*Repeat\w*Object$/.test(name)) {
          stack.push({ kind: "repeat", type: name.slice(1), node: group("Repeat"), clip: [], params: {}, hidden: g.hidden });
        } else if (typeof name === "string" && name === "/ForeignObject") note("foreign object");
        else if (typeof name === "string" && /Mesh/.test(name)) note("gradient mesh");
        else if (name === "/AI11Text") note("text");
        else if (debug && typeof name === "string") debug.ops[`${name} :`] = (debug.ops[`${name} :`] ?? 0) + 1;
        break;
      }
      case ";": {
        const name = toks[toks.length - 2];
        if (typeof name === "string" && /^\/\w*Repeat\w*Object$/.test(name)) {
          for (let i = stack.length - 1; i > 0; i--) {
            if (stack[i].kind === "repeat") {
              while (stack.length - 1 > i) {
                const t = stack[stack.length - 1];
                if (t.kind === "compound") stack.pop();
                else closeContainer("group");
              }
              const f = stack.pop() as Extract<Frame, { kind: "repeat" }>;
              finishRepeat(f);
              break;
            }
          }
        }
        break;
      }
      default:
        if (debug) debug.ops[op] = (debug.ops[op] ?? 0) + 1;
        break;
    }
  }

  // A document cut short can leave containers open; keep what was read.
  while (stack.length > 1) {
    const t = stack[stack.length - 1];
    if (t.kind === "compound") stack.pop();
    else if (t.kind === "repeat") {
      stack.pop();
      finishRepeat(t);
    } else if (t.kind === "layer") {
      stack.pop();
      if (t.node.children.length) add(t.node);
    } else closeContainer("group");
  }

  let nodes = root.node.children;

  // With several artboards, keep only the art that touches this one.
  if (boards.length > 1) {
    const probe: Doc = { version: 2, name: "", width, height, background: null, children: [], monads: [] };
    const keep = (list: SceneNode[]): SceneNode[] =>
      list.flatMap((c) => {
        if (c.type === "group" && layers.has(c)) {
          c.children = keep(c.children);
          return c.children.length ? [c] : [];
        }
        const bb = nodeBounds(probe, c, true);
        if (!bb) return [];
        return bb.x < width && bb.y < height && bb.x + bb.w > 0 && bb.y + bb.h > 0 ? [c] : [];
      });
    nodes = keep(nodes);
  }

  // A full-bleed solid rectangle at the very back is the background color.
  let background: string | null = null;
  const firstOf = (list: SceneNode[]): { owner: SceneNode[]; node: SceneNode } | null => {
    const f = list[0];
    if (!f || !f.visible) return null;
    if (f.type === "group" && !f.clip && f.modifiers.length === 0 && f.opacity === 1) return firstOf(f.children);
    return { owner: list, node: f };
  };
  const back = firstOf(nodes);
  if (back && back.node.type === "path" && back.node.style.fill.kind === "solid" && back.node.style.stroke.kind === "none" && back.node.paths.length === 1 && back.node.opacity === 1) {
    const bb = pathsBounds(transformPaths(back.node.transform, back.node.paths));
    const segs = back.node.paths[0].segs;
    const straight = segs.length === 4 && segs.every((s) => !s.ix && !s.iy && !s.ox && !s.oy);
    if (bb && straight && bb.x <= 1 && bb.y <= 1 && bb.x + bb.w >= width - 1 && bb.y + bb.h >= height - 1) {
      background = back.node.style.fill.color;
      back.owner.shift();
    }
  }
  const prune = (list: SceneNode[]): SceneNode[] =>
    list
      .map((c) => (c.type === "group" ? { ...c, children: prune(c.children) } : c))
      .filter((c) => c.type !== "group" || c.children.length > 0);
  nodes = prune(nodes);
  // One layer holding everything is just a wrapper: show its contents directly.
  if (nodes.length === 1 && nodes[0].type === "group" && !nodes[0].clip && nodes[0].modifiers.length === 0 && nodes[0].opacity === 1 && nodes[0].visible) nodes = nodes[0].children;

  const artboards = boards.length ? boards.map((bd, i) => ({ name: bd.name || `Artboard ${i + 1}`, width: bd.r - bd.l, height: bd.t - bd.b })) : [{ name: "Artboard 1", width, height }];
  tidyNumbers(nodes);
  return { nodes, width, height, background, stats, unsupported, repeats, artboards, artboard: Math.max(0, Math.min(artboards.length - 1, opts.artboard ?? 0)) };
}

/** Import an .ai file's bytes. Throws when the file carries no readable Illustrator data. */
export function importAiFile(bytes: Uint8Array, opts: AiImportOptions = {}): AiImportResult {
  const data = aiPrivateData(bytes);
  if (!data) throw new Error("This .ai file has no Illustrator data the studio can read.");
  return importAiData(data, opts);
}

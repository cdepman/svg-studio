// SVG import: turns an SVG file (hand-made, Illustrator export, or an .ai file
// converted with pdftocairo) into editable nodes.
//
// Handles: groups, transforms, paths and basic shapes, <use>, inline styles and
// simple class stylesheets, linear/radial gradients, clip paths. Anything we
// can't edit (images, text, masks, filters) is kept as sanitized raw markup so
// the artwork still looks right.
//
// pdftocairo writes every gradient fill as "a rect filled with the gradient,
// clipped to the real shape", with hundreds of sampled stops. We fold that back
// into "the shape, filled with the gradient" and thin the stops, which makes
// converted Illustrator files editable and much lighter.
import DOMPurify from "dompurify";
import type { GradientStop, Mat, Paint, PathNode, SceneNode, Style, Subpath } from "../model/types";
import { IDENTITY, chain, multiply, parseTransform, translate } from "../model/matrix";
import { ellipsePath, pathsBounds, polygonPath, rectPath, transformPaths } from "../model/pathGeom";
import { normalizeColor, parseHex } from "../model/color";
import { defaultStyle, newGroup, newPath } from "../model/defaults";
import { parsePathData } from "../geometry/paperOps";
import { uid } from "../model/ids";

export interface ImportResult {
  nodes: SceneNode[];
  width: number;
  height: number;
  background: string | null;
  stats: { paths: number; raw: number; gradients: number };
}

type Css = Record<string, string>;

const INHERITED = ["fill", "stroke", "stroke-width", "fill-opacity", "stroke-opacity", "fill-rule", "stroke-linecap", "stroke-linejoin", "clip-rule"];

export function sanitizeSvgText(text: string): string {
  return DOMPurify.sanitize(text, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["script", "foreignObject", "animate", "animateTransform", "animateMotion", "set"],
    ADD_TAGS: ["use"],
    ADD_ATTR: ["xlink:href", "href", "clip-path", "mask", "filter", "mix-blend-mode"],
  }) as string;
}

function parseStyleAttr(s: string | null): Css {
  const out: Css = {};
  if (!s) return out;
  for (const part of s.split(";")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** Very small stylesheet support: `.a, .b { prop: val }` class rules (what Illustrator writes). */
function parseStylesheets(doc: Document): Map<string, Css> {
  const rules = new Map<string, Css>();
  doc.querySelectorAll("style").forEach((st) => {
    const text = st.textContent ?? "";
    const re = /([^{}]+)\{([^}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const props = parseStyleAttr(m[2]);
      for (const sel of m[1].split(",")) {
        const s = sel.trim();
        if (/^\.[\w-]+$/.test(s)) rules.set(s.slice(1), { ...(rules.get(s.slice(1)) ?? {}), ...props });
      }
    }
  });
  return rules;
}

function num(v: string | null | undefined, d = 0): number {
  if (v == null || v === "") return d;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : d;
}

function refId(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/.exec(v);
  return m ? m[1] : null;
}

/** Drop stops that a straight blend of their neighbours already reproduces. */
export function thinStops(stops: GradientStop[], tol = 3): GradientStop[] {
  if (stops.length <= 2) return stops;
  const keep = [stops[0]];
  let anchor = 0;
  for (let i = 1; i < stops.length - 1; i++) {
    const a = stops[anchor];
    const next = stops[i + 1];
    // Can we drop every stop between anchor and next?
    let ok = true;
    for (let j = anchor + 1; j <= i && ok; j++) {
      const t = (stops[j].offset - a.offset) / Math.max(1e-9, next.offset - a.offset);
      const ca = parseHex(a.color)!;
      const cb = parseHex(next.color)!;
      const cj = parseHex(stops[j].color)!;
      for (let k = 0; k < 3; k++) if (Math.abs(ca[k] + (cb[k] - ca[k]) * t - cj[k]) > tol) ok = false;
      if (Math.abs(a.opacity + (next.opacity - a.opacity) * t - stops[j].opacity) > 0.02) ok = false;
    }
    if (!ok) {
      keep.push(stops[i]);
      anchor = i;
    }
  }
  keep.push(stops[stops.length - 1]);
  return keep;
}

interface Ctx {
  byId: Map<string, Element>;
  classes: Map<string, Css>;
  paints: Map<string, Paint | null>;
  stats: ImportResult["stats"];
  rawDefs: Element | null;
}

function styleOf(el: Element, ctx: Ctx, inherited: Css): Css {
  const out: Css = {};
  for (const k of INHERITED) if (inherited[k] !== undefined) out[k] = inherited[k];
  const own: Css = {};
  for (const k of [...INHERITED, "opacity", "clip-path", "mask", "filter", "display", "visibility"]) {
    const v = el.getAttribute(k);
    if (v !== null) own[k] = v;
  }
  for (const c of (el.getAttribute("class") ?? "").split(/\s+/)) {
    const r = ctx.classes.get(c);
    if (r) Object.assign(own, r);
  }
  Object.assign(own, parseStyleAttr(el.getAttribute("style")));
  return { ...out, ...own };
}

function readStops(g: Element, ctx: Ctx): GradientStop[] {
  let el: Element | null = g;
  const seen = new Set<Element>();
  while (el && !el.querySelector("stop") && !seen.has(el)) {
    seen.add(el);
    const href: string | null = el.getAttribute("href") ?? el.getAttribute("xlink:href");
    el = href ? ctx.byId.get(href.replace(/^#/, "")) ?? null : null;
  }
  if (!el) return [];
  return [...el.querySelectorAll("stop")].map((s) => {
    const st = { ...parseStyleAttr(s.getAttribute("style")) };
    const color = normalizeColor(st["stop-color"] ?? s.getAttribute("stop-color")) ?? "#000000";
    const opacity = num(st["stop-opacity"] ?? s.getAttribute("stop-opacity"), 1);
    let offset = s.getAttribute("offset") ?? "0";
    const o = offset.endsWith("%") ? num(offset) / 100 : num(offset);
    offset = String(o);
    return { offset: Math.max(0, Math.min(1, o)), color, opacity };
  });
}

/** Attribute lookup that follows gradient href inheritance. */
function gattr(g: Element, name: string, ctx: Ctx): string | null {
  let el: Element | null = g;
  const seen = new Set<Element>();
  while (el && !seen.has(el)) {
    seen.add(el);
    const v = el.getAttribute(name);
    if (v !== null) return v;
    const href: string | null = el.getAttribute("href") ?? el.getAttribute("xlink:href");
    el = href ? ctx.byId.get(href.replace(/^#/, "")) ?? null : null;
  }
  return null;
}

function frac(v: string | null, d: number, box: boolean): number {
  if (v === null) return d;
  if (v.endsWith("%")) return num(v) / 100;
  void box;
  return num(v, d);
}

function gradientPaint(id: string, ctx: Ctx): Paint | null {
  if (ctx.paints.has(id)) return ctx.paints.get(id)!;
  const g = ctx.byId.get(id);
  let p: Paint | null = null;
  if (g && (g.tagName === "linearGradient" || g.tagName === "radialGradient")) {
    const units = gattr(g, "gradientUnits", ctx) === "userSpaceOnUse" ? "user" : "box";
    const tr = gattr(g, "gradientTransform", ctx);
    const transform = tr ? parseTransform(tr) : undefined;
    const stops = thinStops(readStops(g, ctx));
    if (g.tagName === "linearGradient") {
      p = {
        kind: "linear",
        units,
        stops,
        x1: frac(gattr(g, "x1", ctx), 0, units === "box"),
        y1: frac(gattr(g, "y1", ctx), 0, units === "box"),
        x2: frac(gattr(g, "x2", ctx), 1, units === "box"),
        y2: frac(gattr(g, "y2", ctx), 0, units === "box"),
        transform,
      };
    } else {
      const cx = frac(gattr(g, "cx", ctx), 0.5, units === "box");
      const cy = frac(gattr(g, "cy", ctx), 0.5, units === "box");
      const fx = gattr(g, "fx", ctx);
      const fy = gattr(g, "fy", ctx);
      p = {
        kind: "radial",
        units,
        stops,
        cx,
        cy,
        r: frac(gattr(g, "r", ctx), 0.5, units === "box"),
        fx: fx === null ? undefined : frac(fx, cx, units === "box"),
        fy: fy === null ? undefined : frac(fy, cy, units === "box"),
        transform,
      };
    }
    if (stops.length === 0) p = null;
    else if (stops.length === 1) p = { kind: "solid", color: stops[0].color };
    if (p) ctx.stats.gradients++;
  }
  ctx.paints.set(id, p);
  return p;
}

function paintOf(v: string | undefined, ctx: Ctx, fallback: Paint): Paint {
  if (v === undefined) return fallback;
  if (v === "none" || v === "transparent") return { kind: "none" };
  const id = refId(v);
  if (id) return gradientPaint(id, ctx) ?? { kind: "none" };
  const c = normalizeColor(v);
  return c ? { kind: "solid", color: c } : fallback;
}

function toStyle(css: Css, ctx: Ctx): Style {
  const s = defaultStyle("#000000");
  s.fill = paintOf(css.fill, ctx, { kind: "solid", color: "#000000" });
  s.stroke = paintOf(css.stroke, ctx, { kind: "none" });
  s.strokeWidth = num(css["stroke-width"], 1);
  s.fillOpacity = num(css["fill-opacity"], 1);
  s.strokeOpacity = num(css["stroke-opacity"], 1);
  s.fillRule = css["fill-rule"] === "evenodd" ? "evenodd" : "nonzero";
  s.lineCap = (css["stroke-linecap"] as Style["lineCap"]) ?? "butt";
  s.lineJoin = (css["stroke-linejoin"] as Style["lineJoin"]) ?? "miter";
  return s;
}

function shapePaths(el: Element): Subpath[] | null {
  switch (el.tagName) {
    case "path":
      // Drop lone points: cairo ends every closed path with a stray "M x y".
      return parsePathData(el.getAttribute("d") ?? "").filter((sp) => sp.segs.length > 1);
    case "rect": {
      const w = num(el.getAttribute("width"));
      const h = num(el.getAttribute("height"));
      if (w <= 0 || h <= 0) return [];
      const rx = num(el.getAttribute("rx"), num(el.getAttribute("ry")));
      const x = num(el.getAttribute("x"));
      const y = num(el.getAttribute("y"));
      if (rx > 0) {
        const r = Math.min(rx, w / 2, h / 2);
        return parsePathData(
          `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
        );
      }
      return [rectPath(x, y, w, h)];
    }
    case "circle": {
      const r = num(el.getAttribute("r"));
      return r > 0 ? [ellipsePath(num(el.getAttribute("cx")), num(el.getAttribute("cy")), r, r)] : [];
    }
    case "ellipse": {
      const rx = num(el.getAttribute("rx"));
      const ry = num(el.getAttribute("ry"));
      return rx > 0 && ry > 0 ? [ellipsePath(num(el.getAttribute("cx")), num(el.getAttribute("cy")), rx, ry)] : [];
    }
    case "line":
      return [
        polygonPath(
          [
            { x: num(el.getAttribute("x1")), y: num(el.getAttribute("y1")) },
            { x: num(el.getAttribute("x2")), y: num(el.getAttribute("y2")) },
          ],
          false
        ),
      ];
    case "polyline":
    case "polygon": {
      const vals = (el.getAttribute("points") ?? "").trim().split(/[\s,]+/).map(Number);
      const pts = [];
      for (let i = 0; i + 1 < vals.length; i += 2) pts.push({ x: vals[i], y: vals[i + 1] });
      return pts.length > 1 ? [polygonPath(pts, el.tagName === "polygon")] : [];
    }
  }
  return null;
}

/** Paths of a clipPath element, in the user space of the element that references it. */
function clipPaths(id: string, ctx: Ctx): Subpath[] | null {
  const cp = ctx.byId.get(id);
  if (!cp || cp.tagName !== "clipPath") return null;
  if (cp.getAttribute("clipPathUnits") === "objectBoundingBox") return null;
  const base = parseTransform(cp.getAttribute("transform"));
  const out: Subpath[] = [];
  for (const child of [...cp.children]) {
    let el = child;
    let m = multiply(base, parseTransform(child.getAttribute("transform")));
    if (child.tagName === "use") {
      const ref = ctx.byId.get((child.getAttribute("href") ?? child.getAttribute("xlink:href") ?? "").replace(/^#/, ""));
      if (!ref) continue;
      el = ref;
      m = chain(parseTransform(ref.getAttribute("transform")), translate(num(child.getAttribute("x")), num(child.getAttribute("y"))), m);
    }
    const p = shapePaths(el);
    if (p === null) return null; // text or something exotic: can't express as paths
    out.push(...transformPaths(m, p));
  }
  return out;
}

function isRect(paths: Subpath[]): boolean {
  if (paths.length !== 1 || paths[0].segs.length !== 4) return false;
  const s = paths[0].segs;
  if (s.some((p) => p.ix || p.iy || p.ox || p.oy)) return false;
  return s.every((p, i) => {
    const q = s[(i + 1) % 4];
    return Math.abs(p.x - q.x) < 1e-6 || Math.abs(p.y - q.y) < 1e-6;
  });
}

/** Is this path a straight-edged convex box that covers the whole clip (so the clip is the real shape)? */
function coversClip(k: PathNode, clip: Subpath[]): boolean {
  const subs = k.paths.filter((sp) => sp.segs.length > 1);
  if (subs.length !== 1) return false;
  const segs = transformPaths(k.transform, subs)[0].segs;
  if (segs.length < 3 || segs.length > 8 || segs.some((p) => p.ix || p.iy || p.ox || p.oy)) return false;
  const cb = pathsBounds(clip);
  if (!cb) return false;
  // Shrink a little: cairo's boxes are sometimes a hair smaller than the shape's bounds.
  const pad = Math.min(1, cb.w / 4, cb.h / 4);
  const corners = [
    { x: cb.x + pad, y: cb.y + pad },
    { x: cb.x + cb.w - pad, y: cb.y + pad },
    { x: cb.x + cb.w - pad, y: cb.y + cb.h - pad },
    { x: cb.x + pad, y: cb.y + cb.h - pad },
  ];
  // Convex polygon test: every corner on the same side of every edge.
  let sign = 0;
  for (let i = 0; i < segs.length; i++) {
    const a = segs[i];
    const b = segs[(i + 1) % segs.length];
    for (const c of corners) {
      const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (Math.abs(cross) < 1e-9) continue;
      const sg = cross > 0 ? 1 : -1;
      if (sign === 0) sign = sg;
      else if (sg !== sign) return false;
    }
  }
  return sign !== 0;
}

function rawNode(el: Element, transform: Mat, css: Css, ctx: Ctx): SceneNode {
  ctx.stats.raw++;
  const clone = el.cloneNode(true) as Element;
  clone.removeAttribute("transform");
  // Carry the defs this markup references (masks, filters, gradients, clips, symbols).
  const ids = new Set<string>();
  const scan = (e: Element) => {
    for (const a of [...e.attributes]) {
      const r = refId(a.value) ?? (a.name.endsWith("href") && a.value.startsWith("#") ? a.value.slice(1) : null);
      if (r && !ids.has(r)) {
        ids.add(r);
        const d = ctx.byId.get(r);
        if (d) scan(d);
      }
    }
    for (const c of [...e.children]) scan(c);
  };
  scan(el);
  const defs = [...ids].map((i) => ctx.byId.get(i)?.outerHTML ?? "").join("");
  const attrs = Object.entries(css)
    .filter(([k]) => INHERITED.includes(k))
    .map(([k, v]) => `${k}="${v.replace(/"/g, "&quot;")}"`)
    .join(" ");
  const markup = `${defs ? `<defs>${defs}</defs>` : ""}<g ${attrs}>${clone.outerHTML}</g>`;
  let box = { x: 0, y: 0, w: 100, h: 100 };
  if (el.tagName === "image") box = { x: num(el.getAttribute("x")), y: num(el.getAttribute("y")), w: num(el.getAttribute("width"), 100), h: num(el.getAttribute("height"), 100) };
  return { id: uid(), type: "raw", name: el.tagName === "image" ? "Image" : el.tagName === "text" ? "Text" : "Artwork", visible: true, locked: false, transform, opacity: 1, modifiers: [], markup, box };
}

function convert(el: Element, inherited: Css, ctx: Ctx, extra: Mat = IDENTITY): SceneNode | null {
  const tag = el.tagName;
  if (["defs", "style", "title", "desc", "metadata", "clipPath", "mask", "linearGradient", "radialGradient", "pattern", "filter", "symbol", "marker"].includes(tag)) return null;
  const css = styleOf(el, ctx, inherited);
  if (css.display === "none" || css.visibility === "hidden") return null;
  const transform = multiply(extra, parseTransform(el.getAttribute("transform")));
  const opacity = num(css.opacity, 1);
  if (css.mask || css.filter || tag === "image" || tag === "text") return rawNode(el, transform, css, ctx);

  let clip: Subpath[] | undefined;
  const clipRef = refId(css["clip-path"]);
  if (clipRef) {
    const cp = clipPaths(clipRef, ctx);
    if (cp === null) return rawNode(el, transform, css, ctx);
    clip = cp;
  }

  let node: SceneNode | null = null;
  if (tag === "g" || tag === "svg" || tag === "a" || tag === "switch") {
    const kids: SceneNode[] = [];
    for (const c of [...el.children]) {
      const n = convert(c, css, ctx);
      if (n) kids.push(n);
    }
    if (!kids.length) return null;
    // cairo's gradient pattern: clip(shape) around one gradient-filled rect/path.
    // Only when the filled path is a mere backdrop (a straight-edged box covering the whole clip):
    // pdftocairo also wraps the result in a second, bounding-box clip, and folding that one
    // would replace the real shape with its bounding rectangle.
    if (clip && kids.length === 1 && kids[0].type === "path" && !kids[0].clip && kids[0].style.stroke.kind === "none" && coversClip(kids[0], clip)) {
      const k = kids[0];
      const f = k.style.fill;
      if (f.kind === "linear" || f.kind === "radial") {
        const fill = f.units === "user" ? { ...f, transform: multiply(k.transform, f.transform ?? IDENTITY) } : f;
        if (f.units === "user") {
          const p = newPath(clip, { ...k.style, fill }, "Gradient shape");
          p.transform = transform;
          p.opacity = opacity * k.opacity;
          return p;
        }
      } else if (f.kind === "solid") {
        // A solid fill clipped to a shape is just the shape.
        const p = newPath(clip, k.style, "Shape");
        p.transform = transform;
        p.opacity = opacity * k.opacity;
        return p;
      }
    }
    // A rectangular clip around a single shape that already fits inside it does nothing.
    if (clip && kids.length === 1 && kids[0].type === "path" && isRect(clip)) {
      const cb = pathsBounds(clip)!;
      const k = kids[0];
      const nb = pathsBounds(transformPaths(k.transform, k.clip ?? k.paths));
      const slack = 1 + (k.style.stroke.kind === "none" ? 0 : k.style.strokeWidth / 2);
      if (nb && nb.x >= cb.x - slack && nb.y >= cb.y - slack && nb.x + nb.w <= cb.x + cb.w + slack && nb.y + nb.h <= cb.y + cb.h + slack) clip = undefined;
    }
    if (kids.length === 1 && !clip && opacity === 1) {
      const k = kids[0];
      return { ...k, transform: multiply(transform, k.transform) };
    }
    node = newGroup(kids, el.getAttribute("id") ?? "Group", transform);
  } else if (tag === "use") {
    const ref = ctx.byId.get((el.getAttribute("href") ?? el.getAttribute("xlink:href") ?? "").replace(/^#/, ""));
    if (!ref || ref === el) return null;
    const off = multiply(transform, translate(num(el.getAttribute("x")), num(el.getAttribute("y"))));
    if (ref.tagName === "symbol") {
      const kids = [...ref.children].map((c) => convert(c, css, ctx)).filter(Boolean) as SceneNode[];
      node = kids.length ? newGroup(kids, "Symbol", off) : null;
    } else node = convert(ref, css, ctx, off);
    if (node && opacity !== 1) node = { ...node, opacity: node.opacity * opacity };
    return node;
  } else {
    const paths = shapePaths(el);
    if (!paths || !paths.length) return null;
    ctx.stats.paths++;
    const p: PathNode = newPath(paths, toStyle(css, ctx), el.getAttribute("id") ?? tag[0].toUpperCase() + tag.slice(1));
    p.transform = transform;
    node = p;
  }
  if (!node) return null;
  node = { ...node, opacity: node.opacity * opacity };
  if (clip) {
    // A rectangular clip that doesn't cut anything is noise (pdftocairo clips everything to the page).
    if (node.type === "path" && clip.length === 1 && clip[0].segs.length === 4) {
      const cb = pathsBounds(clip);
      const nb = pathsBounds(node.paths);
      if (cb && nb && nb.x >= cb.x - 0.5 && nb.y >= cb.y - 0.5 && nb.x + nb.w <= cb.x + cb.w + 0.5 && nb.y + nb.h <= cb.y + cb.h + 0.5) return node;
    }
    // clipPathUnits=userSpaceOnUse is the element's own space (inside its transform), same as node.clip.
    node = { ...node, clip };
  }
  return node;
}

export function importSvgText(text: string): ImportResult {
  const clean = sanitizeSvgText(text);
  const parsed = new DOMParser().parseFromString(clean, "image/svg+xml");
  const svg = parsed.querySelector("svg");
  if (!svg) throw new Error("This file has no SVG drawing in it.");
  const byId = new Map<string, Element>();
  parsed.querySelectorAll("[id]").forEach((e) => byId.set(e.getAttribute("id")!, e));
  const ctx: Ctx = { byId, classes: parseStylesheets(parsed), paints: new Map(), stats: { paths: 0, raw: 0, gradients: 0 }, rawDefs: null };

  const vb = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const hasVb = vb.length === 4 && vb.every(Number.isFinite);
  const width = hasVb ? vb[2] : num(svg.getAttribute("width"), 1000);
  const height = hasVb ? vb[3] : num(svg.getAttribute("height"), 1000);
  const shift: Mat = hasVb && (vb[0] || vb[1]) ? translate(-vb[0], -vb[1]) : IDENTITY;

  const rootCss = styleOf(svg, ctx, {});
  let nodes: SceneNode[] = [];
  for (const c of [...svg.children]) {
    const n = convert(c, rootCss, ctx, shift);
    if (n) nodes.push(n);
  }

  // A full-bleed solid rectangle at the back is the background color. A lone shape filling the file is the artwork.
  let background: string | null = null;
  const first = nodes[0];
  if (nodes.length > 1 && first?.type === "path" && first.style.fill.kind === "solid" && first.paths.length === 1 && first.opacity === 1) {
    const b = pathsBounds(transformPaths(first.transform, first.paths));
    if (b && b.x <= 1 && b.y <= 1 && b.w >= width - 2 && b.h >= height - 2) {
      background = first.style.fill.color;
      nodes = nodes.slice(1);
    }
  }
  return { nodes, width, height, background, stats: ctx.stats };
}

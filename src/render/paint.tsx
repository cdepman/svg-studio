// Paint → SVG attributes and gradient definitions.
import type { GradientStop, Paint } from "../model/types";
import { mix } from "../model/color";
import { toSvg } from "../model/matrix";

export interface Tint {
  color: string;
  amount: number;
}

export function tintColor(c: string, tint: Tint | null): string {
  return tint && tint.amount > 0 ? mix(c, tint.color, tint.amount) : c;
}

/** Returns the attribute value for fill/stroke and, for gradients, the <defs> element to emit. */
export function paintAttr(paint: Paint, id: string, tint: Tint | null): { value: string; def: JSX.Element | null } {
  switch (paint.kind) {
    case "none":
      return { value: "none", def: null };
    case "solid":
      return { value: tintColor(paint.color, tint), def: null };
    case "linear":
    case "radial":
      return { value: `url(#${id})`, def: gradientDef(paint, id, tint) };
  }
}

function stops(list: GradientStop[], tint: Tint | null) {
  return list.map((s, i) => (
    <stop key={i} offset={s.offset} stopColor={tintColor(s.color, tint)} stopOpacity={s.opacity === 1 ? undefined : s.opacity} />
  ));
}

export function gradientDef(p: Paint, id: string, tint: Tint | null): JSX.Element | null {
  if (p.kind === "linear") {
    return (
      <linearGradient
        key={id}
        id={id}
        gradientUnits={p.units === "box" ? "objectBoundingBox" : "userSpaceOnUse"}
        x1={p.x1}
        y1={p.y1}
        x2={p.x2}
        y2={p.y2}
        gradientTransform={p.transform ? toSvg(p.transform) : undefined}
      >
        {stops(p.stops, tint)}
      </linearGradient>
    );
  }
  if (p.kind === "radial") {
    return (
      <radialGradient
        key={id}
        id={id}
        gradientUnits={p.units === "box" ? "objectBoundingBox" : "userSpaceOnUse"}
        cx={p.cx}
        cy={p.cy}
        r={p.r}
        fx={p.fx}
        fy={p.fy}
        gradientTransform={p.transform ? toSvg(p.transform) : undefined}
      >
        {stops(p.stops, tint)}
      </radialGradient>
    );
  }
  return null;
}

/** A representative solid color for a paint (swatches, layer thumbnails). */
export function paintSwatch(p: Paint): string | null {
  if (p.kind === "solid") return p.color;
  if (p.kind === "linear" || p.kind === "radial") return p.stops[0]?.color ?? null;
  return null;
}

export function paintCss(p: Paint): string {
  if (p.kind === "solid") return p.color;
  if (p.kind === "linear" || p.kind === "radial") {
    const s = p.stops.map((st) => `${st.color} ${Math.round(st.offset * 100)}%`).join(", ");
    return p.kind === "linear" ? `linear-gradient(90deg, ${s})` : `radial-gradient(circle, ${s})`;
  }
  return "transparent";
}

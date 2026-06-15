// Resolve visible layers into a fresh, portable SVG, back-to-front. PRD §12, §14.
// Hidden layers are omitted; locked state does not affect export; selection UI
// is never exported.
import {
  instanceOpacity,
  instanceLocalTransform,
  instanceSpokeTransform,
  instanceTransform,
  boundsReach,
  maxAbsScale,
  paintOrder,
  seamTuckPairs,
} from "../canvas/repeatMath";
import { animationReachPadding, centerPathStyles, motionClassName } from "../motion/centerPath";
import {
  effectsReachPadding,
  effectsStyles,
  instanceEffectStyleText,
  isLayerAnimated,
} from "../motion/effects";
import { recolorMarkup } from "./recolor";
import type { Layer } from "../types";

const EXPORT_MARGIN = 8;
const EXPORT_MAX_DISPLAY_SIZE = 720;

const fmt = (value: number) => Number(value.toFixed(3)).toString();

function displaySizeForViewBox(w: number, h: number) {
  const safeW = Math.max(1, w);
  const safeH = Math.max(1, h);
  const scale = Math.min(1, EXPORT_MAX_DISPLAY_SIZE / Math.max(safeW, safeH));
  return { width: safeW * scale, height: safeH * scale };
}

function svgRootAttrs(w: number, h: number) {
  const display = displaySizeForViewBox(w, h);
  return [
    `viewBox="0 0 ${fmt(w)} ${fmt(h)}"`,
    `width="${fmt(display.width)}"`,
    `height="${fmt(display.height)}"`,
    `preserveAspectRatio="xMidYMid meet"`,
    `style="max-width:100%;height:auto;display:block;"`,
  ].join(" ");
}

function emptySvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" ${svgRootAttrs(100, 100)}></svg>\n`;
}

function layerBounds(layer: Layer) {
  const { params, center, motif, scale } = layer;
  const halfDiag = 0.5 * Math.hypot(motif.box.width, motif.box.height) * maxAbsScale(params);
  const reach = (params.radiusOffset + halfDiag) * scale;
  return {
    minX: center.x - reach,
    minY: center.y - reach,
    maxX: center.x + reach,
    maxY: center.y + reach,
  };
}

function animatedLayerBounds(layer: Layer) {
  const b = layerBounds(layer);
  const { params, motif, scale } = layer;
  const halfDiag = 0.5 * Math.hypot(motif.box.width, motif.box.height) * maxAbsScale(params);
  // The motion path's farthest travel is world px; effects reach is local px.
  const reach = (params.radiusOffset + halfDiag + effectsReachPadding(layer)) * scale + animationReachPadding(layer);
  return {
    minX: Math.min(b.minX, layer.center.x - reach),
    minY: Math.min(b.minY, layer.center.y - reach),
    maxX: Math.max(b.maxX, layer.center.x + reach),
    maxY: Math.max(b.maxY, layer.center.y + reach),
  };
}

function layerMarkup(layer: Layer, animated: boolean): string {
  const { params, center, motif, id } = layer;
  const motifId = `motif-${id}`;
  const anim = animated && isLayerAnimated(layer);
  // Same seam fix as LayerArt, still or animated: redraw the wrap copy on top,
  // masked by a seam neighbour, so it shows only in the overlap. No clipping.
  const useTuck = params.tuck && params.count > 1;

  // Per-component fill: one recolored def per distinct override color, each
  // overriding <use> pointed at its colored source. Mirrors LayerArt.
  const overrideColors = Array.from(
    new Set(Object.values(layer.components).map((c) => c.fill).filter((f): f is string => !!f))
  );
  const colorDefId = new Map(overrideColors.map((c, n) => [c, `${motifId}-c${n}`]));
  const hrefForIndex = (i: number) => {
    const f = layer.components[i]?.fill;
    return f ? `#${colorDefId.get(f)}` : `#${motifId}`;
  };

  const order = paintOrder(params.count, params.paintOffset);
  const tuckPairs = useTuck
    ? seamTuckPairs(params.count, params.paintOffset, params.seamBlend).map((pair, k) => ({
        ...pair,
        maskId: `seam-tuck-${id}-${k}`,
      }))
    : [];
  const maskReach =
    boundsReach(params, motif.box) +
    animationReachPadding(layer) / (layer.scale || 1) +
    effectsReachPadding(layer) +
    16;

  const instanceBody = (i: number, alt = false, maskSource = false) =>
    `            <g class="instance-placement" transform="${anim ? instanceSpokeTransform(params, i) : instanceTransform(params, i)}" opacity="${instanceOpacity(params, i)}">
              <g class="instance-motion-wrapper motion-wrapper ${motionClassName(id)}">
                <g class="instance-radial-wrapper"${anim ? instanceEffectStyleText(layer, i) : ""}>
                  <g class="instance-wave-wrapper">
                    <g class="instance-local-transform"${anim ? ` transform="${instanceLocalTransform(params, i)}"` : ""}>
                      <g class="instance-spin-wrapper"><g class="instance-pulse-wrapper">
                        <g class="instance-follow-wrapper">
                          <use${maskSource ? ' class="instance-mask-source"' : alt ? ' class="alt"' : ""} href="${hrefForIndex(i)}"/>
                        </g>
                      </g></g>
                    </g>
                  </g>
                </g>
              </g>
            </g>`;

  const useEl = (i: number, alt = false, maskId = "") =>
    `          <g${maskId ? ` mask="url(#${maskId})"` : ""}>
${instanceBody(i, alt, false)}
          </g>`;

  let defs = "";
  let body = order.map((i) => useEl(i)).join("\n");
  if (tuckPairs.length) {
    defs += tuckPairs
      .map(
        (pair) =>
          `\n    <mask id="${pair.maskId}" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="${-maskReach}" y="${-maskReach}" width="${2 * maskReach}" height="${2 * maskReach}" style="mask-type: alpha;">\n${instanceBody(pair.mask, false, true)}\n    </mask>`
      )
      .join("");
    body += `\n${tuckPairs.map((pair) => useEl(pair.top, true, pair.maskId)).join("\n")}`;
  }

  const colorDefs = overrideColors
    .map(
      (c) =>
        `\n    <g id="${colorDefId.get(c)}" transform="translate(${-motif.anchorX},${-motif.anchorY})">${recolorMarkup(motif.innerHtml, c)}</g>`
    )
    .join("");

  return `  <defs>
    <g id="${motifId}" transform="translate(${-motif.anchorX},${-motif.anchorY})">${motif.innerHtml}</g>${colorDefs}${defs}
  </defs>
  <g class="layer" data-layer-id="${id}">
    <g class="layer-center-root" transform="translate(${center.x},${center.y})">
      <g class="${animated && layer.effects?.compositeSpin.enabled ? `repeat-root composite-spin ${motionClassName(id)}-composite` : "repeat-root"}">
        <g class="repeat-scale" transform="scale(${layer.scale})">
${body}
        </g>
      </g>
    </g>
  </g>`;
}

function buildSvgFromLayers(layers: Layer[], animated: boolean): string {
  const visible = layers.filter((l) => l.visible);
  if (visible.length === 0) {
    return emptySvg();
  }

  // Union of every visible layer's bounds, with a margin.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const l of visible) {
    const b = animated ? animatedLayerBounds(l) : layerBounds(l);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }
  const x = minX - EXPORT_MARGIN;
  const y = minY - EXPORT_MARGIN;
  const w = maxX - minX + EXPORT_MARGIN * 2;
  const h = maxY - minY + EXPORT_MARGIN * 2;

  // Back-to-front = array order.
  const body = visible.map((layer) => layerMarkup(layer, animated)).join("\n");
  const style = animated ? [centerPathStyles(visible, true), effectsStyles(visible, true)].filter(Boolean).join("\n") : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" ${svgRootAttrs(w, h)}>
${style ? `<style>${style}\n</style>\n` : ""}<g transform="translate(${-x},${-y})">
${body}
</g>
</svg>
`;
}

export function buildExportSvg(layers: Layer[]): string {
  return buildSvgFromLayers(layers, false);
}

export function buildAnimatedExportSvg(layers: Layer[]): string {
  return buildSvgFromLayers(layers, true);
}

export function buildExportSvgFromRenderedLayers(layersRoot: SVGGElement | null): string | null {
  if (!layersRoot || typeof XMLSerializer === "undefined") return null;

  const layerNodes = Array.from(layersRoot.children).filter(
    (el): el is SVGGElement =>
      el.namespaceURI === "http://www.w3.org/2000/svg" &&
      el.tagName.toLowerCase() === "g" &&
      el.classList.contains("layer") &&
      el.hasAttribute("data-layer-id")
  );
  if (layerNodes.length === 0) return emptySvg();

  let box: DOMRect;
  try {
    box = layersRoot.getBBox();
  } catch {
    return null;
  }

  const x = box.x - EXPORT_MARGIN;
  const y = box.y - EXPORT_MARGIN;
  const w = Math.max(1, box.width) + EXPORT_MARGIN * 2;
  const h = Math.max(1, box.height) + EXPORT_MARGIN * 2;
  const serializer = new XMLSerializer();
  const body = layerNodes
    .map((node) => {
      const clone = node.cloneNode(true) as SVGGElement;
      // The per-copy `.instance-hit` rects are invisible in-app via CSS, but a
      // standalone SVG has no CSS so their (missing) fill defaults to BLACK and
      // they paint over the artwork. Strip them — they're pointer targets only.
      clone.querySelectorAll(".instance-hit").forEach((el) => el.remove());
      return serializer.serializeToString(clone);
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" ${svgRootAttrs(w, h)}>
<g transform="translate(${-x},${-y})">
${body}
</g>
</svg>
`;
}

export function ensureSvgFilename(filename = "radial-repeat.svg") {
  const trimmed = filename.trim();
  const safeName = trimmed.length > 0 ? trimmed : "radial-repeat";
  return safeName.toLowerCase().endsWith(".svg") ? safeName : `${safeName}.svg`;
}

export function downloadSvg(svgText: string, filename = "radial-repeat.svg") {
  const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = ensureSvgFilename(filename);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

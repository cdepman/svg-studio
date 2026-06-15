// One layer's artwork: its motif def and instances. Copies are painted once in
// `paintOrder`. When "hide seam" (tuck) is on, the wrap copy is then redrawn on
// top, masked by its seam neighbour's alpha, so the one cyclic-overlap seam
// reads like every other junction (see seamTuckPairs). No ring-wide clipping —
// nothing gets sliced. The drag proxy skips tuck for speed.
//
// React.memo + a stable `layer` reference means a commit that changes ONE layer
// re-renders only that layer. A center/slider drag mutates the DOM imperatively
// and re-renders nothing here. PRD §11, §15.
import { memo } from "react";
import {
  instanceOpacity,
  instanceLocalTransform,
  instanceSpokeTransform,
  instanceTransform,
  boundsReach,
  paintOrder,
  seamTuckPairs,
  subsetIndices,
} from "./repeatMath";
import { PROXY_CAP } from "../config";
import { animationReachPadding, motionClassName } from "../motion/centerPath";
import { effectsReachPadding, instanceEffectStyle, isLayerAnimated } from "../motion/effects";
import { recolorMarkup } from "../motif/recolor";
import { partTransformAttr, paintedPartMarkup } from "../motif/parts";
import type { Layer } from "../types";

interface LayerArtProps {
  layer: Layer;
  /** Render only a representative subset (drag-time fidelity fallback). PRD §9. */
  proxy: boolean;
  /** Design edits the atomic motif. Seam/tuck clips are repeat-rendering only. */
  disableTuck?: boolean;
  /** True only while CSS preview playback is actively moving instances. */
  animationsMoving: boolean;
}

function LayerArtImpl({ layer, proxy, disableTuck = false }: LayerArtProps) {
  const p = layer.params;
  const motifId = `motif-${layer.id}`;

  const animated = isLayerAnimated(layer);
  // The seam fix is the same whether still or animated: redraw the wrap copy on
  // top, masked by a seam neighbour, so it shows only in their overlap. The mask
  // content tracks any motion because it is a real instance body (the imperative
  // sweep moves it like every other copy). The drag proxy skips it for speed.
  const showTuck = p.tuck && !disableTuck && !proxy && p.count > 1;
  const order = proxy ? subsetIndices(p.count, PROXY_CAP) : paintOrder(p.count, p.paintOffset);
  const tuckPairs = showTuck
    ? seamTuckPairs(p.count, p.paintOffset, p.seamBlend).map((pair, k) => ({
        ...pair,
        maskId: `seam-tuck-${layer.id}-${k}`,
      }))
    : [];
  const e = layer.effects;
  const compositeSpin = !!e?.compositeSpin.enabled;

  // Per-component fill: one recolored <defs> entry per distinct override color,
  // so each instance <use> can point at its own colored source. PRD components.
  const overrideColors = Array.from(
    new Set(Object.values(layer.components).map((c) => c.fill).filter((f): f is string => !!f))
  );
  const colorDefId = new Map(overrideColors.map((c, n) => [c, `${motifId}-c${n}`]));
  const hrefForIndex = (i: number) => {
    const f = layer.components[i]?.fill;
    return f ? `#${colorDefId.get(f)}` : `#${motifId}`;
  };
  const hitRect = {
    x: layer.motif.box.x - layer.motif.anchorX,
    y: layer.motif.box.y - layer.motif.anchorY,
    width: layer.motif.box.width,
    height: layer.motif.box.height,
  };
  // The mask's userSpaceOnUse box must enclose the moved/scaled/effect-displaced
  // copy at every frame, else the mask would clip the redraw to a stale window.
  const maskReach =
    boundsReach(p, layer.motif.box) +
    animationReachPadding(layer) / (layer.scale || 1) +
    effectsReachPadding(layer) +
    16;

  // `alt` tags the seam-tuck redraw so it's distinguishable from the base pass;
  // both carry `instance` so the imperative sweep updates them together. The
  // effects signature is in the key so toggling an effect remounts cleanly.
  const effectSig = e
    ? `${+e.individualSpin.enabled}${+e.compositeSpin.enabled}${+e.scalePulse.enabled}${+e.radialPulse.enabled}${+e.wave?.enabled}`
    : "";
  const instanceKeyPrefix = animated
    ? `${p.count}:${p.angleOffset}:${p.radiusOffset}:${layer.scale}:${effectSig}`
    : "";
  const InstanceBody = (i: number, alt = false, hit = true, maskSource = false) => (
    <>
      <g
        data-i={i}
        className="instance-placement"
        transform={animated ? instanceSpokeTransform(p, i) : instanceTransform(p, i)}
        opacity={instanceOpacity(p, i)}
      >
        <g className={`instance-motion-wrapper motion-wrapper ${motionClassName(layer.id)}`}>
          {/* radial-pulse wrapper: translateX runs along the spoke (outward).
              It must be INSIDE motion-{id} so the radial CSS (a descendant
              selector) matches; it also holds the per-copy effect vars. */}
          <g className="instance-radial-wrapper" style={instanceEffectStyle(layer, i)}>
            {/* wave wrapper: translateY runs tangent to the spoke. */}
            <g className="instance-wave-wrapper">
              <g className="instance-local-transform" transform={animated ? instanceLocalTransform(p, i) : undefined}>
                {/* spin + pulse wrappers rotate/scale the copy about its own center. */}
                <g className="instance-spin-wrapper">
                  <g className="instance-pulse-wrapper">
                    <g className="instance-follow-wrapper">
                      <use data-i={i} className={maskSource ? "instance-mask-source" : alt ? "instance alt" : "instance"} href={hrefForIndex(i)} />
                      {hit && (
                        <rect
                          data-i={i}
                          className="instance-hit"
                          x={hitRect.x}
                          y={hitRect.y}
                          width={hitRect.width}
                          height={hitRect.height}
                        />
                      )}
                    </g>
                  </g>
                </g>
              </g>
            </g>
          </g>
        </g>
      </g>
    </>
  );
  // `keyId` disambiguates tuck redraws of the SAME copy index (several pairs can
  // lift the same wrap copy), which would otherwise collide on the React key.
  const Use = (i: number, alt = false, hit = true, maskId = "", keyId = "") => (
    <g key={`${instanceKeyPrefix}:${alt ? `${keyId || i}-alt` : i}`} mask={maskId ? `url(#${maskId})` : undefined}>
      {InstanceBody(i, alt, hit, false)}
    </g>
  );

  return (
    <g className="layer" data-layer-id={layer.id}>
      <defs>
        {/* Motif anchored so its center sits at local (0,0). When the motif has
            addressable parts, render them as individual groups (tagged for live
            imperative part-drag) instead of one opaque blob. */}
        {layer.motif.parts ? (
          <g id={motifId} transform={`translate(${-layer.motif.anchorX},${-layer.motif.anchorY})`}>
            {layer.motif.defs && <g dangerouslySetInnerHTML={{ __html: layer.motif.defs }} />}
            {layer.motif.parts
              .filter((part) => part.visible)
              .map((part) => (
                <g
                  key={part.id}
                  data-part-render={part.id}
                  transform={partTransformAttr(part.transform, part.cx, part.cy) ?? "translate(0 0)"}
                  dangerouslySetInnerHTML={{ __html: paintedPartMarkup(part) }}
                />
              ))}
          </g>
        ) : (
          <g
            id={motifId}
            transform={`translate(${-layer.motif.anchorX},${-layer.motif.anchorY})`}
            dangerouslySetInnerHTML={{ __html: layer.motif.innerHtml }}
          />
        )}
        {overrideColors.map((c) => (
          <g
            key={c}
            id={colorDefId.get(c)}
            transform={`translate(${-layer.motif.anchorX},${-layer.motif.anchorY})`}
            dangerouslySetInnerHTML={{ __html: recolorMarkup(layer.motif.innerHtml, c) }}
          />
        ))}
        {tuckPairs.map((pair) => (
          <mask
            key={`${pair.maskId}-defs`}
            id={pair.maskId}
            maskUnits="userSpaceOnUse"
            maskContentUnits="userSpaceOnUse"
            x={-maskReach}
            y={-maskReach}
            width={2 * maskReach}
            height={2 * maskReach}
            style={{ maskType: "alpha" }}
          >
            {InstanceBody(pair.mask, false, false, true)}
          </mask>
        ))}
      </defs>

      {/* layer-center-root: its translate changes during moves. Each repeated
          item gets its own motion-wrapper so synchronized path animation is
          applied per copy, not once to the whole layer. */}
      <g
        className="layer-center-root"
        transform={`translate(${layer.center.x},${layer.center.y})`}
      >
        <g className={compositeSpin ? `repeat-root composite-spin ${motionClassName(layer.id)}-composite` : "repeat-root"}>
          <g className="repeat-scale" transform={`scale(${layer.scale})`}>
            {/* Base pass: every copy once, in paint order. */}
            {order.map((i) => Use(i))}
            {/* Seam tuck: lift the wrap copy over its seam neighbour(s), each
                redraw masked to only the overlap, so nothing else is touched. */}
            {tuckPairs.map((pair) => Use(pair.top, true, false, pair.maskId, pair.maskId))}
          </g>
        </g>
      </g>
    </g>
  );
}

export const LayerArt = memo(LayerArtImpl);

import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { Canvas } from "./Canvas";
import { useScene } from "./useScene";
import { unionBounds } from "./selectionBounds";
import { importSvgFromText } from "../motif/importSvg";
import { DEFAULT_MOTIF_SVG } from "../defaultMotif";
import { createLayer } from "../document/layers";
import { createCenterPathAnimation } from "../motion/centerPath";
import type { Layer, RepeatParams } from "../types";

const params: RepeatParams = {
  count: 8,
  angleOffset: 0,
  radiusOffset: 120,
  sourceRotation: 0,
  sourceScale: 1,
  orientationMode: "rotateWithCircle",
  scaleStep: 0,
  opacityStep: 0,
  paintOffset: 0,
  tuck: false,
  seamBlend: 2,
};

function layer(overrides: Partial<Layer> = {}): Layer {
  return {
    ...createLayer({ name: "L", motif: importSvgFromText(DEFAULT_MOTIF_SVG), params, center: { x: 0, y: 0 } }),
    ...overrides,
  };
}

function Host({ layers, selected, designView = null }: { layers: Layer[]; selected: Set<string>; designView?: "context" | "isolated" | null }) {
  const scene = useScene();
  const editable = layers.filter((l) => selected.has(l.id) && l.visible && !l.locked);
  const gizmo = unionBounds(editable);
  return (
    <Canvas
      layers={layers}
      selectedIds={selected}
      gizmo={gizmo}
      selectionBoxes={[]}
      designView={designView}
      dblClickTarget="component"
      componentEdit={null}
      onComponentSelect={() => {}}
      onComponentExit={() => {}}
      onCommitComponent={() => {}}
      partEdit={null}
      onEnterPartMode={() => {}}
      onSelectPart={() => {}}
      onSelectParts={() => {}}
      onCommitPartTransform={() => {}}
      onCommitPartTransforms={() => {}}
      onDuplicatePart={() => {}}
      onDuplicateParts={() => {}}
      onPickLayer={() => false}
      onExitPart={() => {}}
      motionCss=""
      motionPath={null}
      drawingMotionPath={false}
      motionAnchor={null}
      animationsMoving={false}
      tool="select"
      pencil={{ size: 2, smoothing: 70, pressure: 0 }}
      fillColor="#7c93ff"
      strokeColor="#181818"
      strokeWidth={2}
      onDrawCommit={() => {}}
      viewport={{ tx: 0, ty: 0, s: 1 }}
      dragging={false}
      setDragging={() => {}}
      scene={scene}
      onLayerPointerDown={() => {}}
      onMarqueeSelect={() => {}}
      onMotionPathDrawn={() => {}}
      onSelectLayersByRect={() => false}
      isDuplicateModifierActive={() => false}
      onResizePointerDown={() => {}}
      onRotatePointerDown={() => {}}
      onZoom={() => {}}
      onPinchZoom={() => {}}
      panBy={() => {}}
    />
  );
}

describe("Canvas layer stack + selection gizmo", () => {
  it("renders only visible layers, back-to-front", () => {
    const a = layer({ id: "a" });
    const b = layer({ id: "b", visible: false });
    const html = renderToString(<Host layers={[a, b]} selected={new Set(["a"])} />);
    expect(html).toContain('data-layer-id="a"');
    expect(html).not.toContain('data-layer-id="b"');
  });

  it("draws the gizmo (frame + handles + rotate knob) for an editable selection", () => {
    const a = layer({ id: "a" });
    const html = renderToString(<Host layers={[a]} selected={new Set(["a"])} />);
    expect(html).toContain("gizmo-frame");
    expect((html.match(/gizmo-handle/g) ?? []).length).toBe(4);
    expect(html).toContain("gizmo-rotate-knob");
  });

  it("tucks the seam with a mask in Arrange, and disables it in Design mode", () => {
    const a = layer({ id: "a", params: { ...params, tuck: true, count: 24, radiusOffset: 200 } });
    const arrangeHtml = renderToString(<Host layers={[a]} selected={new Set(["a"])} />);
    expect(arrangeHtml).toContain("seam-tuck-a-0");
    const designHtml = renderToString(<Host layers={[a]} selected={new Set(["a"])} designView="context" />);
    // Design edits the atomic motif, so the repeat-only seam tuck is suppressed.
    expect(designHtml).not.toContain("seam-tuck-a");
  });

  it("never slices the ring with clips — the seam tuck is mask-only (still + animated)", () => {
    // A motif that crosses the center (huge box, tiny radius) is the case the
    // old half-disk clip sliced visibly. The fix uses NO clip at all here.
    const wide = { ...params, tuck: true, count: 24, radiusOffset: 40 };
    const bigMotif = { ...importSvgFromText(DEFAULT_MOTIF_SVG), box: { x: 0, y: 0, width: 400, height: 400 }, anchorX: 200, anchorY: 200 };
    const still = layer({ id: "a", params: wide, motif: bigMotif });
    const a = { ...still, animation: createCenterPathAnimation(still, { x: 120, y: 40 }) };
    for (const l of [still, a]) {
      const html = renderToString(<Host layers={[l]} selected={new Set(["a"])} />);
      expect(html).not.toContain("clipPath"); // nothing carves the ring
      expect(html).not.toContain("clip-path");
      expect(html).not.toContain("seam-opp-a");
      expect(html).not.toContain("seam-half-a");
      expect(html).toContain("seam-tuck-a-0"); // seam still hidden, via mask
    }
  });

  it("draws no gizmo for a selected locked layer (art still shows)", () => {
    const a = layer({ id: "a", locked: true });
    const html = renderToString(<Host layers={[a]} selected={new Set(["a"])} />);
    expect(html).toContain('data-layer-id="a"');
    expect(html).not.toContain("gizmo-frame");
  });

  it("the gizmo wraps the union of all selected layers", () => {
    const a = layer({ id: "a", center: { x: -50, y: 0 } });
    const b = layer({ id: "b", center: { x: 50, y: 0 } });
    const html = renderToString(<Host layers={[a, b]} selected={new Set(["a", "b"])} />);
    // union center is at x=0; a single gizmo wraps both layers.
    expect((html.match(/class="gizmo"/g) ?? []).length).toBe(1);
  });
});

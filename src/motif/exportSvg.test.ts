import { describe, expect, it } from "vitest";
import {
  buildAnimatedExportSvg,
  buildExportSvg,
  buildExportSvgFromRenderedLayers,
  ensureSvgFilename,
} from "./exportSvg";
import { createLayer } from "../document/layers";
import { createCenterPathAnimation } from "../motion/centerPath";
import type { Layer, Motif, RepeatParams } from "../types";

const motif: Motif = {
  innerHtml: "<rect width='10' height='10'/>",
  anchorX: 5,
  anchorY: 5,
  box: { x: 0, y: 0, width: 10, height: 10 },
  weight: 1,
  simplified: false,
};

const params: RepeatParams = {
  count: 4,
  angleOffset: 0,
  radiusOffset: 50,
  sourceRotation: 0,
  sourceScale: 1,
  orientationMode: "rotateWithCircle",
  scaleStep: 0,
  opacityStep: 0,
  paintOffset: 0,
  tuck: false,
  seamBlend: 2,
};

const mk = (over: Partial<Layer>) => ({
  ...createLayer({ name: "L", motif, params, center: { x: 0, y: 0 } }),
  ...over,
});

describe("buildExportSvg (PRD §14)", () => {
  it("omits hidden layers and keeps locked visible layers", () => {
    const a = mk({ id: "a", visible: true, locked: false });
    const b = mk({ id: "b", visible: false }); // hidden
    const c = mk({ id: "c", visible: true, locked: true }); // locked but visible
    const svg = buildExportSvg([a, b, c]);
    expect(svg).toContain('data-layer-id="a"');
    expect(svg).not.toContain('data-layer-id="b"');
    expect(svg).toContain('data-layer-id="c"');
  });

  it("emits layers back-to-front (array order)", () => {
    const a = mk({ id: "back" });
    const b = mk({ id: "front" });
    const svg = buildExportSvg([a, b]);
    expect(svg.indexOf('data-layer-id="back"')).toBeLessThan(
      svg.indexOf('data-layer-id="front"')
    );
  });

  it("gives each layer an independent motif def and resolves all copies", () => {
    const a = mk({ id: "a" });
    const svg = buildExportSvg([a]);
    expect(svg).toContain('id="motif-a"');
    expect((svg.match(/<use /g) ?? []).length).toBe(4); // count 4, no tuck
  });

  it("emits a colored def per component override and points that copy's use at it", () => {
    const a = mk({ id: "a", components: { 0: { fill: "#ff0000" }, 2: { fill: "#ff0000" } } });
    const svg = buildExportSvg([a]);
    // One recolored def for the shared override color.
    expect(svg).toContain('id="motif-a-c0"');
    // The overridden copies point at the colored def; the rest at the base.
    expect((svg.match(/href="#motif-a-c0"/g) ?? []).length).toBe(2);
    expect((svg.match(/href="#motif-a"/g) ?? []).length).toBe(2);
  });

  it("normalizes the document canvas to a positive origin for thumbnail renderers", () => {
    const a = mk({ id: "a", center: { x: -100, y: -50 } });
    const svg = buildExportSvg([a]);
    expect(svg).toContain('viewBox="0 0 ');
    expect(svg).toContain('<g transform="translate(');
  });

  it("caps the exported display size while preserving the full vector viewBox", () => {
    const a = mk({ id: "a", params: { ...params, radiusOffset: 4000 } });
    const svg = buildExportSvg([a]);
    const attrs = svg.match(/viewBox="0 0 ([^"]+) ([^"]+)" width="([^"]+)" height="([^"]+)"/);
    expect(attrs).toBeTruthy();
    const [, viewW, viewH, width, height] = attrs!;
    expect(parseFloat(viewW)).toBeGreaterThan(1200);
    expect(parseFloat(viewH)).toBeGreaterThan(1200);
    expect(parseFloat(width)).toBeLessThanOrEqual(720);
    expect(parseFloat(height)).toBeLessThanOrEqual(720);
    expect(svg).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(svg).toContain("max-width:100%");
  });

  it("returns an empty (but valid) svg when nothing is visible", () => {
    const a = mk({ id: "a", visible: false });
    const svg = buildExportSvg([a]);
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("<use");
  });

  it("can snapshot the currently rendered layer transforms from the canvas", () => {
    const svgEl = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const root = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const repeatRoot = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");

    root.classList.add("layers-root");
    layer.classList.add("layer");
    layer.setAttribute("data-layer-id", "a");
    repeatRoot.classList.add("repeat-root");
    repeatRoot.setAttribute("transform", "translate(25,30)");
    use.setAttribute("href", "#motif-a");

    repeatRoot.appendChild(use);
    layer.appendChild(repeatRoot);
    root.appendChild(layer);
    svgEl.appendChild(root);
    Object.defineProperty(root, "getBBox", {
      value: () => ({ x: -10, y: 20, width: 100, height: 80 }),
    });

    const svg = buildExportSvgFromRenderedLayers(root);
    expect(svg).toContain('viewBox="0 0 116 96"');
    expect(svg).toContain('<g transform="translate(18,-12)">');
    expect(svg).toContain('data-layer-id="a"');
    expect(svg).toContain('transform="translate(25,30)"');
  });

  it("strips the invisible .instance-hit rects (they default to black without CSS)", () => {
    const svgEl = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const root = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    const hit = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    layer.classList.add("layer");
    layer.setAttribute("data-layer-id", "a");
    use.setAttribute("href", "#motif-a");
    hit.classList.add("instance-hit"); // no fill → black in a standalone SVG
    layer.appendChild(use);
    layer.appendChild(hit);
    root.appendChild(layer);
    svgEl.appendChild(root);
    Object.defineProperty(root, "getBBox", { value: () => ({ x: 0, y: 0, width: 100, height: 100 }) });

    const svg = buildExportSvgFromRenderedLayers(root)!;
    expect(svg).toContain("<use"); // real artwork kept
    expect(svg).not.toContain("instance-hit"); // hit rects removed
  });

  it("forces downloaded filenames to keep an .svg extension", () => {
    expect(ensureSvgFilename("radial-repeat-004")).toBe("radial-repeat-004.svg");
    expect(ensureSvgFilename("radial-repeat-004.SVG")).toBe("radial-repeat-004.SVG");
    expect(ensureSvgFilename("  ")).toBe("radial-repeat.svg");
  });

  it("animated export includes the CSS motion path while static export does not", () => {
    const a = mk({ id: "a", center: { x: 10, y: 20 } });
    a.animation = createCenterPathAnimation(a, { x: 110, y: 70 });

    expect(buildExportSvg([a])).not.toContain("@keyframes motion-a-keyframes");
    const svg = buildAnimatedExportSvg([a]);
    expect(svg).toContain("@keyframes motion-a-keyframes");
    expect(svg).toContain("transform: translate(0px, 0px)");
    expect((svg.match(/class="instance-motion-wrapper motion-wrapper motion-a"/g) ?? []).length).toBe(4);
    expect(svg).not.toContain('clip-path="url(#seam-');
  });

  it("animated export includes looping effects (no center path needed)", () => {
    const a = mk({
      id: "a",
      effects: {
        individualSpin: { enabled: true, periodSeconds: 6, direction: "ccw", stagger: true },
        compositeSpin: { enabled: true, periodSeconds: 12, direction: "cw" },
        scalePulse: { enabled: false, periodSeconds: 3, amount: 0.2, stagger: false },
        radialPulse: { enabled: true, periodSeconds: 3, amount: 40, stagger: false },
        wave: { enabled: true, periodSeconds: 4, amount: 35, frequency: 4, direction: "cw", stagger: true },
      },
    });
    const svg = buildAnimatedExportSvg([a]);
    expect(svg).toContain("instance-spin-wrapper");
    expect(svg).toContain("@keyframes motion-a-spin");
    expect(svg).toContain("--spin-delay");
    expect(svg).toContain("animation-direction: reverse"); // ccw spin
    // radial pulse: the wrapper must sit INSIDE motion-a so the `.motion-a
    // .instance-radial-wrapper` descendant selector matches.
    expect(svg).toContain("@keyframes motion-a-radial");
    // In the body markup the motion-wrapper must wrap the radial wrapper.
    expect(svg.indexOf("motion-wrapper motion-a")).toBeLessThan(svg.lastIndexOf("instance-radial-wrapper"));
    expect(svg.indexOf("instance-radial-wrapper")).toBeLessThan(svg.lastIndexOf("instance-wave-wrapper"));
    expect(svg).toContain("@keyframes motion-a-wave");
    expect(svg).toContain("--wave-delay");
    // composite spin marks repeat-root and emits its keyframes
    expect(svg).toContain("repeat-root composite-spin motion-a-composite");
    expect(svg).toContain("@keyframes motion-a-composite-spin");
    // static export carries none of it
    const stat = buildExportSvg([a]);
    expect(stat).not.toContain("@keyframes motion-a-spin");
    expect(stat).not.toContain("--spin-delay");
  });

  it("hides the seam with local overlap masks (no ring-wide clipping), still or animated", () => {
    const make = () => mk({ id: "a", params: { ...params, tuck: true, seamBlend: 2 } });

    for (const svg of [buildExportSvg([make()]), (() => {
      const a = make();
      a.animation = createCenterPathAnimation(a, { x: 110, y: 70 });
      return buildAnimatedExportSvg([a]);
    })()]) {
      // No half-disk sector clips slicing the ring, and no window clip either.
      expect(svg).not.toContain('clip-path="url(#seam-');
      expect(svg).not.toContain("moving-tuck-window");
      // The seam tuck is a masked redraw of the wrap copy.
      expect(svg).toContain('id="seam-tuck-a-0"');
      expect(svg).toContain('mask="url(#seam-tuck-a-0)"');
      expect(svg).toContain('class="instance-mask-source"');
      expect(svg).toContain('class="alt"');
    }
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import App from "./App";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  act(() => { root = createRoot(container); root.render(<App />); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

const click = (el: Element | null | undefined) =>
  act(() => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const keydown = (key: string, init: KeyboardEventInit = {}) =>
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init })); });

const button = (text: string) =>
  Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.trim() === text);
const titleBtn = (sub: string) =>
  Array.from(container.querySelectorAll("button")).find((b) => b.getAttribute("title")?.includes(sub));
const setMode = (m: "design" | "arrange" | "animate") => {
  const label = m === "animate" ? "Animate" : m === "arrange" ? "Arrange" : "Design";
  click(Array.from(container.querySelectorAll(".mode-btn")).find((b) => b.textContent?.includes(label)));
};
const newLayer = () => click(container.querySelector('[title="New layer"]'));
const selectAll = () => keydown("a", { metaKey: true });
// Enter draw mode and commit a freehand motion path (creates the animation).
const drawMotionPath = () => {
  click(button("Add motion path"));
  const svg = container.querySelector("svg.canvas-svg")!;
  act(() => svg.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 20, button: 0 })));
  act(() => window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 60, clientY: 70 })));
  act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 120, clientY: 90 })));
};

const rows = () => container.querySelectorAll(".layer-row");
const canvas = () => container.querySelector("svg.canvas-svg")!;
const canvasLayerIds = () =>
  Array.from(canvas().querySelectorAll("[data-layer-id]")).map((e) => e.getAttribute("data-layer-id"));
const gizmos = () => canvas().querySelectorAll(".gizmo");
const resizeHandles = () => canvas().querySelectorAll(".gizmo-handle");
const instances = () => canvas().querySelectorAll("use.instance:not(.alt)");
const sliderByLabel = (label: string) => {
  const ctl = Array.from(container.querySelectorAll(".inspector .ctl")).find(
    (c) => c.querySelector(".ctl-label")?.textContent === label
  );
  return ctl?.querySelector("input[type=range]") as HTMLInputElement;
};
const valByLabel = (label: string) => {
  const ctl = Array.from(container.querySelectorAll(".inspector .ctl")).find(
    (c) => c.querySelector(".ctl-label")?.textContent === label
  );
  return ctl?.querySelector(".ctl-val")?.textContent;
};
const placementTransforms = (root: Element | Document = canvas()) =>
  Array.from(root.querySelectorAll(".instance-placement")).map((e) => e.getAttribute("transform") ?? "");
const setCanvasRect = (width = 1000, height = 800) => {
  Object.defineProperty(canvas(), "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width,
      height,
      right: width,
      bottom: height,
      toJSON: () => ({}),
    }),
  });
};

function setRange(input: Element, value: number) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  act(() => { setter.call(input, String(value)); input.dispatchEvent(new Event("input", { bubbles: true })); });
}

describe("App layer interactions", () => {
  it("starts with one layer, selected and rendered on canvas", () => {
    setMode("arrange");
    expect(rows()).toHaveLength(1);
    expect(rows()[0].className).toContain("selected");
    expect(canvasLayerIds()).toHaveLength(1);
  });

  it("Design mode exposes the full layer stack so every motif is reachable", () => {
    // Two layers, then back to Design: both layers must be selectable (not just
    // one composition). The active layer's parts are shown inline beneath it.
    setMode("arrange");
    newLayer();
    setMode("design");
    const layerRows = () => Array.from(container.querySelectorAll(".layer-row:not(.part-row)"));
    expect(layerRows().length).toBe(2); // both layers reachable
    // selecting the other layer makes it the active (selected) one
    act(() => layerRows()[1].dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    expect(layerRows()[1].className).toContain("is-selected");
  });

  it("Design: the part toolbar duplicates and deletes the selected part", () => {
    // Default Design mode; the default motif's parts show under the layer.
    const partRows = () => Array.from(container.querySelectorAll(".layer-row.part-row"));
    const ctxBtn = (label: string) =>
      Array.from(container.querySelectorAll(".ctx-toolbar button")).find((b) => b.textContent?.includes(label));
    const startCount = partRows().length;
    expect(startCount).toBeGreaterThan(0);
    // Select a part via its panel row → the toolbar switches to part actions.
    act(() => partRows()[0].dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    expect(ctxBtn("Duplicate")).toBeTruthy();
    click(ctxBtn("Duplicate"));
    expect(partRows().length).toBe(startCount + 1);
    click(ctxBtn("Delete"));
    expect(partRows().length).toBe(startCount);
  });

  it("Design: duplicated part selections are inserted as a block below the selection", () => {
    const partRows = () => Array.from(container.querySelectorAll(".layer-row.part-row"));
    const ctxBtn = (label: string) =>
      Array.from(container.querySelectorAll(".ctx-toolbar button")).find((b) => b.textContent?.includes(label));
    const startCount = partRows().length;
    expect(startCount).toBeGreaterThan(2);
    act(() => partRows()[0].dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    act(() => partRows()[1].dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, shiftKey: true })));
    click(ctxBtn("Duplicate"));
    const rowsAfter = partRows();
    expect(rowsAfter).toHaveLength(startCount + 2);
    expect(rowsAfter[0].className).not.toContain("selected");
    expect(rowsAfter[1].className).not.toContain("selected");
    expect(rowsAfter[2].className).toContain("selected");
    expect(rowsAfter[3].className).toContain("selected");
  });

  it("Design: Alt-dragging a part duplicates it", () => {
    const partRows = () => Array.from(container.querySelectorAll(".layer-row.part-row"));
    const startCount = partRows().length;
    expect(startCount).toBeGreaterThan(0);
    const part = container.querySelector(".part-hit-shape")!;
    act(() => part.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100, button: 0, altKey: true })));
    act(() => window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 132, clientY: 118, altKey: true })));
    act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 132, clientY: 118, altKey: true })));
    expect(partRows()).toHaveLength(startCount + 1);
    expect(partRows()[1].className).toContain("selected");
  });

  it("Design: Alt-dragging selected parts previews a copy without moving the originals", () => {
    const partRows = () => Array.from(container.querySelectorAll(".layer-row.part-row"));
    const startCount = partRows().length;
    expect(startCount).toBeGreaterThan(2);
    act(() => partRows()[0].dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    act(() => partRows()[1].dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, shiftKey: true })));
    const hit = container.querySelector(".part-hit-shape") as SVGGElement;
    const firstPartId = hit.getAttribute("data-part-hit")!;
    const original = canvas().querySelector(`[data-part-render="${firstPartId}"]`)!;
    const originalTransform = original.getAttribute("transform");
    act(() => hit.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100, button: 0, altKey: true })));
    act(() => window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 132, clientY: 118, altKey: true })));
    expect(original.getAttribute("transform")).toBe(originalTransform);
    expect(container.querySelector(`[data-part-ghost="${firstPartId}"]`)?.getAttribute("transform")).not.toBe(originalTransform);
    act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 132, clientY: 118, altKey: true })));
    expect(partRows()).toHaveLength(startCount + 2);
  });

  it("Style panel can make a part's fill transparent (no fill)", () => {
    // Default Design mode; select a part so the Style panel targets it.
    const partRows = () => Array.from(container.querySelectorAll(".layer-row.part-row"));
    act(() => partRows()[0].dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    const noneBtn = () => Array.from(container.querySelectorAll(".none-btn")).find((b) => b.textContent === "none") as HTMLButtonElement;
    expect(noneBtn().className).not.toContain("is-on");
    click(noneBtn());
    expect(noneBtn().className).toContain("is-on"); // transparent now
    expect(container.querySelector(".part-swatch.is-none")).toBeTruthy();
    expect(canvas().innerHTML).toContain('fill="none"'); // rendered with no fill
    click(noneBtn()); // back to a colour
    expect(noneBtn().className).not.toContain("is-on");
  });

  it("New Layer adds a second layer and selects it", () => {
    setMode("arrange");
    newLayer();
    expect(rows()).toHaveLength(2);
    expect(canvasLayerIds()).toHaveLength(2);
    expect(rows()[0].className).toContain("selected");
  });

  it("Duplicate adds a copy below the original and selects the new layer", () => {
    setMode("arrange");
    click(button("Duplicate"));
    expect(rows()).toHaveLength(2);
    expect(container.textContent).toContain("Radial Repeat 1 copy");
    expect(rows()[1].textContent).toContain("Radial Repeat 1 copy");
    expect(rows()[1].className).toContain("selected");
    expect(rows()[0].className).not.toContain("selected");
  });

  it("Duplicate acts on the whole selection when multiple are selected", () => {
    setMode("arrange");
    newLayer();
    selectAll();
    click(button("Duplicate"));
    expect(rows()).toHaveLength(4);
    expect(Array.from(rows()).filter((r) => r.className.includes("selected"))).toHaveLength(2);
  });

  it("groups selected layers with the keyboard shortcut", () => {
    setMode("arrange");
    newLayer();
    selectAll();
    keydown("g", { metaKey: true });
    expect(container.textContent).toContain("group · 2 items");
    expect(rows()).toHaveLength(3); // group row + 2 members
    keydown("g", { metaKey: true, shiftKey: true });
    expect(container.textContent).not.toContain("group · 2 items");
    expect(rows()).toHaveLength(2);
  });

  it("Undo / Redo revert and restore document edits", () => {
    setMode("arrange");
    expect((titleBtn("Undo") as HTMLButtonElement).disabled).toBe(true);
    newLayer();
    expect(rows()).toHaveLength(2);
    expect((titleBtn("Undo") as HTMLButtonElement).disabled).toBe(false);
    click(titleBtn("Undo"));
    expect(rows()).toHaveLength(1);
    click(titleBtn("Redo"));
    expect(rows()).toHaveLength(2);
  });

  it("coalesces a rapid run of border-color edits into one undo step", () => {
    // Default mode is Design; the Style panel exposes Fill + Border swatches.
    expect((titleBtn("Undo") as HTMLButtonElement).disabled).toBe(true);
    const borderRow = Array.from(container.querySelectorAll(".style-row")).find((r) => r.textContent?.includes("Border"))!;
    const input = borderRow.querySelector('input[type="color"]') as HTMLInputElement;
    const setColor = (hex: string) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      act(() => { setter.call(input, hex); input.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    setColor("#111111"); setColor("#222222"); setColor("#333333");
    expect((titleBtn("Undo") as HTMLButtonElement).disabled).toBe(false);
    // the whole picker drag collapses to ONE history step → one undo empties it.
    click(titleBtn("Undo"));
    expect((titleBtn("Undo") as HTMLButtonElement).disabled).toBe(true);
  });

  it("undo still fires when a non-text input (a range slider) has focus", () => {
    setMode("arrange");
    newLayer();
    expect(rows()).toHaveLength(2);
    // A focused range slider must NOT swallow ⌘Z (it isn't text entry).
    const slider = container.querySelector('input[type="range"]')!;
    act(() => slider.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, bubbles: true })));
    expect(rows()).toHaveLength(1);
  });

  it("keyboard undo and redo shortcuts use the current document state", () => {
    setMode("arrange");
    newLayer();
    expect(rows()).toHaveLength(2);
    keydown("z", { metaKey: true });
    expect(rows()).toHaveLength(1);
    keydown("z", { metaKey: true, shiftKey: true });
    expect(rows()).toHaveLength(2);
    keydown("z", { ctrlKey: true });
    expect(rows()).toHaveLength(1);
    keydown("y", { ctrlKey: true });
    expect(rows()).toHaveLength(2);
  });

  it("creates a center-path animation and toggles playback", () => {
    setMode("animate");
    drawMotionPath();
    expect(canvas().querySelector(".motion-path-line")).toBeTruthy();
    expect(container.textContent).toContain("Duration");

    click(button("Play"));
    const style = canvas().querySelector("style")?.textContent ?? "";
    expect(style).toContain("@keyframes");
    expect(style).toContain("animation-play-state: running");
    expect(canvas().querySelectorAll(".instance-motion-wrapper.motion-wrapper").length).toBeGreaterThan(0);

    click(button("Pause"));
    expect(canvas().querySelector("style")?.textContent ?? "").toContain("animation-play-state: paused");
  });

  it("plain scroll pans the canvas; pinch/⌥ scroll zooms", () => {
    const svg = canvas();
    const panZoom = svg.querySelector("g[transform]")!; // the translate(tx,ty) scale(s) group
    const zoomVal = () => container.querySelector(".zoom-val")?.textContent;
    const transformBefore = panZoom.getAttribute("transform");
    const zoomBefore = zoomVal();
    // plain wheel → pan (translate changes), zoom unchanged
    act(() => svg.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true })));
    expect(panZoom.getAttribute("transform")).not.toBe(transformBefore);
    expect(zoomVal()).toBe(zoomBefore);
    // ctrl/pinch wheel → zoom (zoom % changes)
    act(() => svg.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true })));
    expect(zoomVal()).not.toBe(zoomBefore);
  });

  it("Animate mode starts with a collapsed timeline; enabling an effect auto-plays it", () => {
    setMode("animate");
    expect(container.querySelector(".timeline.is-collapsed")).toBeTruthy();
    expect(canvas().querySelector("style")?.textContent ?? "").not.toContain("animation-play-state: running");
    // Hitting the first switch (an effect card) starts playback automatically.
    const spin = Array.from(container.querySelectorAll(".fx-head")).find((b) => b.textContent?.includes("Individual spin"));
    click(spin);
    expect(canvas().querySelector("style")?.textContent ?? "").toContain("animation-play-state: running");
  });

  it("Clear removes every animation from the selection and labels the count", () => {
    setMode("arrange"); newLayer(); selectAll(); // two layers selected
    setMode("animate");
    const clear = () => Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Clear"));
    expect(clear()).toBeFalsy(); // nothing to clear yet
    click(Array.from(container.querySelectorAll(".fx-head")).find((b) => b.textContent?.includes("Individual spin")));
    expect(clear()?.textContent).toContain("Clear 2 animations"); // both layers animated
    click(clear());
    expect(canvas().querySelector("style")?.textContent ?? "").not.toContain("@keyframes");
    expect(clear()).toBeFalsy(); // button gone once nothing is animated
  });

  it("Design mode renders the motif at rest — no animation CSS to offset the part overlay", () => {
    setMode("animate");
    drawMotionPath(); // applies a center-path animation
    expect(canvas().querySelector("style")?.textContent ?? "").toContain("@keyframes");
    // Back in Design, the editable unit must sit at its rest pose so the part
    // gizmo/marquee line up — so no motion/effect CSS is emitted.
    setMode("design");
    expect(canvas().querySelector("style")?.textContent ?? "").not.toContain("@keyframes");
  });

  it("switching editing contexts preserves the current pan and zoom", () => {
    setCanvasRect();
    const panZoom = () => Array.from(canvas().children).find((el) => el.tagName.toLowerCase() === "g")!;
    const before = panZoom().getAttribute("transform");
    setMode("arrange");
    expect(panZoom().getAttribute("transform")).toBe(before);
    setMode("animate");
    expect(panZoom().getAttribute("transform")).toBe(before);
    setMode("design");
    expect(panZoom().getAttribute("transform")).toBe(before);
  });

  it("adds an animation to every selected layer at once", () => {
    setMode("arrange");
    newLayer(); // 2 layers
    selectAll();
    setMode("animate");
    drawMotionPath();
    // both layers now report animation in the panel meta
    expect((container.textContent?.match(/· anim/g) ?? []).length).toBe(2);
    // and both have animated repeat wrappers on the canvas
    expect(canvas().querySelectorAll("use.instance:not(.alt)")).toHaveLength(24); // 2 layers × 12 real copies
    expect(canvas().querySelectorAll("mask[id^='seam-tuck-']")).toHaveLength(4); // 2 layers × seamBlend 2 overlap masks
  });

  it("does not use seam clip paths once a layer has animation", () => {
    setMode("animate");
    drawMotionPath();
    expect(canvas().querySelectorAll("clipPath[id^='seam-']")).toHaveLength(0);
    expect(instances()).toHaveLength(12);
    expect(canvas().querySelectorAll("mask[id^='seam-tuck-']")).toHaveLength(2);
    expect(canvas().querySelectorAll("use.instance-mask-source")).toHaveLength(2);
    expect(canvas().querySelectorAll("use.instance.alt")).toHaveLength(2);
  });

  it("draws a freehand motion path", () => {
    setMode("animate");
    click(button("Add motion path"));
    const svg = canvas();
    act(() => svg.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 20, button: 0 })));
    act(() => window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 60, clientY: 70 })));
    act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 120, clientY: 90 })));
    // the committed path renders as a curve, and playback rides an offset-path
    const d = canvas().querySelector(".motion-path-line")?.getAttribute("d") ?? "";
    expect(d.startsWith("M")).toBe(true);
    click(button("Preview"));
    expect(canvas().querySelector("style")?.textContent ?? "").toContain("@keyframes");
  });

  it("keeps animated repeat instances synchronized when count changes during playback", () => {
    setMode("animate");
    drawMotionPath();
    click(button("Preview"));
    setRange(sliderByLabel("Count"), 24);
    expect(instances()).toHaveLength(24);
    const wrappers = Array.from(canvas().querySelectorAll<SVGGElement>(".instance-motion-wrapper.motion-wrapper"));
    expect(wrappers.length).toBeGreaterThanOrEqual(24);
    // one per-layer offset-path drives every copy (no per-instance vars needed)
    expect(canvas().querySelector("style")?.textContent ?? "").toContain("@keyframes");
  });

  it("hiding a layer removes it from the canvas but keeps the panel row", () => {
    setMode("arrange");
    const beforeId = canvasLayerIds()[0];
    // layer-row icon toggles fire on pointerdown (matches the design)
    act(() => container.querySelector('.layer-row [title="Hide"]')!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    expect(rows()).toHaveLength(1);
    expect(canvasLayerIds()).not.toContain(beforeId);
  });

  it("deleting the only layer leaves an empty document", () => {
    click(button("Delete"));
    expect(rows()).toHaveLength(0);
    expect(container.textContent).toContain("Select a layer to edit its settings.");
    expect(canvasLayerIds()).toHaveLength(0);
  });

  it("Select All highlights every row and draws one union gizmo", () => {
    setMode("arrange");
    newLayer();
    selectAll();
    expect(Array.from(rows()).every((r) => r.className.includes("selected"))).toBe(true);
    expect(gizmos()).toHaveLength(1);
    expect(resizeHandles()).toHaveLength(4);
    expect(container.textContent).toContain("All layers (2)");
  });

  it("count edits a single layer, and a multi-selection sets every layer's count", () => {
    setMode("arrange");
    expect(instances()).toHaveLength(12);
    expect(sliderByLabel("Count").disabled).toBe(false);
    setRange(sliderByLabel("Count"), 6);
    expect(instances()).toHaveLength(6);
    expect(placementTransforms().some((t) => t.includes("translate(140,0)") && !t.includes("translate(0,0)"))).toBe(true);
    // Multi-selection: Count stays editable and applies to ALL selected layers.
    newLayer(); // a fresh 12-count layer
    selectAll();
    expect(sliderByLabel("Count").disabled).toBe(false);
    setRange(sliderByLabel("Count"), 8);
    // both layers now have 8 copies → 16 instances total.
    expect(instances()).toHaveLength(16);
  });

  it("the color swatch recolors the selected layer's fill", () => {
    const swatch = container.querySelector(".tool-swatch input[type=color]")! as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(swatch, "#ff0000");
      swatch.dispatchEvent(new Event("input", { bubbles: true }));
      swatch.dispatchEvent(new Event("change", { bubbles: true }));
    });
    // the selected layer's motif now renders with the new fill
    expect(canvas().querySelector('.layer [fill="#ff0000"]')).not.toBeNull();
  });

  it("grabbing a layer's artwork and dragging moves its center", () => {
    setMode("arrange");
    const centerRoot = () => canvas().querySelector(".layer .layer-center-root")!;
    expect(centerRoot().getAttribute("transform")).toBe("translate(0,0)");
    const art = canvas().querySelector(".layer use.instance")!;
    act(() => art.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100, button: 0 })));
    act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 130, clientY: 150 })));
    expect(centerRoot().getAttribute("transform")).toBe("translate(30,50)");
  });

  it("Option + grabbing artwork duplicates and moves the copy", () => {
    setMode("arrange");
    expect(rows()).toHaveLength(1);
    const art = canvas().querySelector(".layer use.instance")!;
    act(() => art.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100, button: 0, altKey: true })));
    act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 130, clientY: 150 })));
    expect(rows()).toHaveLength(2);
    const centers = Array.from(canvas().querySelectorAll(".layer-center-root")).map((e) => e.getAttribute("transform"));
    expect(centers).toContain("translate(0,0)");
    expect(centers).toContain("translate(30,50)");
  });

  it("the floating duplicate modifier makes the next artwork drag copy", () => {
    setMode("arrange");
    const modifier = titleBtn("Duplicate modifier")!;
    act(() => modifier.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 88, clientY: 92, button: 0 })));
    act(() => modifier.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 88, clientY: 92, button: 0 })));
    expect(modifier.getAttribute("aria-pressed")).toBe("true");
    const art = canvas().querySelector(".layer use.instance")!;
    act(() => art.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100, button: 0 })));
    act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 125, clientY: 135 })));
    expect(rows()).toHaveLength(2);
    expect(modifier.getAttribute("aria-pressed")).toBe("false");
  });

  it("the floating duplicate modifier still allows selecting before duplicate-dragging", () => {
    setMode("arrange");
    newLayer();
    const modifier = titleBtn("Duplicate modifier")!;
    act(() => modifier.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 88, clientY: 92, button: 0 })));
    act(() => modifier.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 88, clientY: 92, button: 0 })));
    const backLayerArt = canvas().querySelectorAll(".layer[data-layer-id]")[0].querySelector("use.instance")!;
    act(() => backLayerArt.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100, button: 0 })));
    act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 100, clientY: 100 })));
    expect(rows()).toHaveLength(2);
    expect(rows()[1].className).toContain("selected");
    expect(modifier.getAttribute("aria-pressed")).toBe("true");

    const selectedBackLayerArt = canvas().querySelectorAll(".layer[data-layer-id]")[0].querySelector("use.instance")!;
    act(() => selectedBackLayerArt.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100, button: 0 })));
    act(() => window.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 130, clientY: 140 })));
    act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 130, clientY: 140 })));
    expect(rows()).toHaveLength(3);
    expect(modifier.getAttribute("aria-pressed")).toBe("false");
  });

  it("Option + dragging a resize handle duplicates and resizes the copy", () => {
    setMode("arrange");
    expect(rows()).toHaveLength(1);
    const handle = canvas().querySelector(".gizmo-handle")!;
    act(() => handle.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 0, button: 0, altKey: true })));
    act(() => window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 250, clientY: 0 })));
    expect(rows()).toHaveLength(2);
    const scales = Array.from(canvas().querySelectorAll(".repeat-scale")).map((e) => e.getAttribute("transform"));
    expect(scales).toContain("scale(1)");
    expect(scales).toContain("scale(2.5)");
  });

  const pe = (type: string, x: number, y: number, pointerType = "mouse", pressure = 0.5) => {
    const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperty(e, "pointerId", { value: 1 });
    Object.defineProperty(e, "pointerType", { value: pointerType });
    Object.defineProperty(e, "pressure", { value: pressure });
    Object.defineProperty(e, "getCoalescedEvents", { value: () => [e] });
    return e;
  };
  const touch = (type: string, points: [number, number][]) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, "touches", {
      value: points.map(([clientX, clientY]) => ({ clientX, clientY })),
    });
    return e;
  };
  const drawStroke = (a: [number, number], b: [number, number], c: [number, number], d: [number, number]) => {
    const svg = canvas();
    act(() => svg.dispatchEvent(pe("pointerdown", a[0], a[1])));
    act(() => { svg.dispatchEvent(pe("pointermove", b[0], b[1])); svg.dispatchEvent(pe("pointermove", c[0], c[1])); svg.dispatchEvent(pe("pointermove", d[0], d[1])); });
    act(() => svg.dispatchEvent(pe("pointerup", d[0], d[1])));
  };
  const instancesIn = (layerIndex: number) =>
    canvas().querySelectorAll(`[data-layer-id]`)[layerIndex]?.querySelectorAll("use.instance:not(.alt)").length;
  const panZoom = () => Array.from(canvas().children).find((el) => el.tagName.toLowerCase() === "g")!;

  it("Pencil creates a single-piece layer per stroke (no auto-repeat)", () => {
    // Pencil is a Design tool; assert via the canvas (mode-independent).
    click(titleBtn("Pencil"));
    drawStroke([200, 200], [260, 210], [300, 260], [210, 300]);
    expect(canvasLayerIds()).toHaveLength(2);
    expect(container.textContent).toContain("Drawn Shape 1");
    const drawnG = canvas().querySelector(".layer[data-layer-id]:last-of-type")!;
    // a drawn shape starts as ONE piece, not a radial repeat.
    expect(drawnG.querySelectorAll("use.instance:not(.alt)")).toHaveLength(1);
    expect(drawnG.querySelector(".instance-placement")?.getAttribute("transform")).toContain("translate(0,0)");
    expect(canvas().querySelector(".layer path[fill]")).not.toBeNull();
    drawStroke([400, 400], [460, 410], [500, 460], [410, 500]);
    expect(canvasLayerIds()).toHaveLength(3);
    expect(container.textContent).toContain("Drawn Shape 2");
  });

  it("a drawn single piece becomes a repeat only via Radialize", () => {
    click(titleBtn("Pencil"));
    drawStroke([200, 200], [260, 210], [300, 260], [210, 300]);
    click(button("Done"));
    const drawnLayer = () => canvas().querySelector(".layer[data-layer-id]:last-of-type")!;
    expect(instancesIn(1)).toBe(1); // single piece
    expect(placementTransforms(drawnLayer())[0]).toContain("translate(0,0)");
    click(button("Radialize"));
    expect(instancesIn(1)!).toBeGreaterThan(1);
    expect(placementTransforms(drawnLayer()).some((t) => t.includes("translate(140,0)") && !t.includes("translate(0,0)"))).toBe(true);
  });

  it("raising Count on a drawn single piece seeds a real repeat radius", () => {
    click(titleBtn("Pencil"));
    drawStroke([200, 200], [260, 210], [300, 260], [210, 300]);
    click(button("Done"));
    setMode("arrange");
    const drawnLayer = () => canvas().querySelector(".layer[data-layer-id]:last-of-type")!;
    expect(placementTransforms(drawnLayer())[0]).toContain("translate(0,0)");
    setRange(sliderByLabel("Count"), 6);
    expect(drawnLayer().querySelectorAll("use.instance:not(.alt)")).toHaveLength(6);
    expect(placementTransforms(drawnLayer()).some((t) => t.includes("translate(140,0)") && !t.includes("translate(0,0)"))).toBe(true);
    expect(valByLabel("Radius offset")).toBe("140");
  });

  it("Pencil mode ignores touch input for drawing", () => {
    click(titleBtn("Pencil"));
    const before = canvasLayerIds().length;
    const svg = canvas();
    act(() => svg.dispatchEvent(pe("pointerdown", 200, 200, "touch")));
    act(() => svg.dispatchEvent(pe("pointermove", 260, 240, "touch")));
    act(() => svg.dispatchEvent(pe("pointerup", 260, 240, "touch", 0)));
    expect(canvasLayerIds()).toHaveLength(before);
  });

  it("Hand tool pans with touch and pen input", () => {
    click(titleBtn("Hand"));
    expect(panZoom().getAttribute("transform")).toBe("translate(0,0) scale(1)");
    const svg = canvas();
    act(() => svg.dispatchEvent(pe("pointerdown", 200, 200, "touch")));
    act(() => svg.dispatchEvent(pe("pointermove", 240, 230, "touch")));
    act(() => svg.dispatchEvent(pe("pointerup", 240, 230, "touch", 0)));
    expect(panZoom().getAttribute("transform")).toBe("translate(40,30) scale(1)");
    act(() => svg.dispatchEvent(pe("pointerdown", 240, 230, "pen")));
    act(() => svg.dispatchEvent(pe("pointermove", 260, 250, "pen")));
    act(() => svg.dispatchEvent(pe("pointerup", 260, 250, "pen", 0)));
    expect(panZoom().getAttribute("transform")).toBe("translate(60,50) scale(1)");
  });

  it("two-finger touch pinch zooms the canvas around the gesture midpoint", () => {
    const svg = canvas();
    expect(panZoom().getAttribute("transform")).toBe("translate(0,0) scale(1)");
    act(() => svg.dispatchEvent(touch("touchstart", [[200, 200], [300, 200]])));
    act(() => svg.dispatchEvent(touch("touchmove", [[150, 200], [350, 200]])));
    expect(panZoom().getAttribute("transform")).toBe("translate(-250,-200) scale(2)");
  });
});

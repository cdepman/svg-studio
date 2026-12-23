// The drawing surface: renders the scene, routes input, draws tool overlays.
//
// Input model (iPad first):
//   Apple Pencil (and mouse) -> the active tool
//   one finger               -> pans (or draws, if "finger draws" is on); a tap selects
//   two fingers              -> pinch zoom and pan; a quick two-finger tap undoes
//   three-finger tap         -> redo
//   While the Pencil is down, touches are ignored (palm rejection).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDocStore } from "../store/docStore";
import { panelCover, panelsOverlay, useUiStore, type Viewport } from "../store/uiStore";
import { scopeChildren } from "../model/tree";
import { listBounds } from "../model/bounds";
import { MonadDefs, SceneNodes, type RenderCtx } from "../render/Scene";
import { motionCss } from "../render/motionCss";
import { useEchoMotion } from "./useEchoMotion";
import type { Pt } from "../model/types";
import type { Target, Tool, ToolEvent } from "../tools/types";
import { selectTool } from "../tools/selectTool";
import { pencilTool } from "../tools/pencilTool";
import { penTool, penUndo } from "../tools/penTool";
import { shapeTool } from "../tools/shapeTool";
import { directTool } from "../tools/directTool";
import { Overlays } from "./Overlays";
import { ModifierPuck } from "./ModifierPuck";
import { SelectionBar } from "./SelectionBar";

// Touch screens get the on-screen Shift puck; keyboards already have Shift.
const hasTouch = typeof navigator !== "undefined" && navigator.maxTouchPoints > 0;

const TOOLS: Record<string, Tool> = { select: selectTool, pencil: pencilTool, pen: penTool, shape: shapeTool, direct: directTool };

interface PointerRec {
  id: number;
  type: string;
  start: Pt;
  cur: Pt;
  t0: number;
}

function readTarget(el: Element | null): Target {
  const t: Target = { topId: null, leafId: null, copy: null, handle: null };
  if (!el) return t;
  const handle = el.closest("[data-handle]");
  if (handle) t.handle = handle.getAttribute("data-handle");
  let cur: Element | null = el;
  while (cur && !cur.hasAttribute("data-scene-root")) {
    const id = cur.getAttribute("data-node-id");
    if (id) {
      if (!t.leafId) t.leafId = id;
      t.topId = id;
    }
    if (t.copy === null && cur.hasAttribute("data-copy")) t.copy = Number(cur.getAttribute("data-copy"));
    cur = cur.parentElement;
  }
  if (!cur) {
    t.topId = null;
    t.leafId = null;
  }
  return t;
}

export function fitViewport(box: { x: number; y: number; w: number; h: number }, width: number, height: number, pad = 72): Viewport {
  const k = Math.min((width - pad * 2) / Math.max(box.w, 1), (height - pad * 2) / Math.max(box.h, 1));
  const kk = Math.max(0.02, Math.min(20, k));
  return { k: kk, x: width / 2 - (box.x + box.w / 2) * kk, y: height / 2 - (box.y + box.h / 2) * kk };
}

export function Canvas() {
  const doc = useDocStore((s) => s.doc);
  const scope = useDocStore((s) => s.scope);
  const nodes = scopeChildren(doc, scope);
  const tool = useUiStore((s) => s.tool);
  const viewport = useUiStore((s) => s.viewport);
  const playing = useUiStore((s) => s.playing);
  const fitRequest = useUiStore((s) => s.fitRequest);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  /** The view the last fit produced; still current means nobody has panned or zoomed since. */
  const fitted = useRef<Viewport | null>(null);

  const ctx: RenderCtx = useMemo(() => ({ idp: "", tint: null, monads: doc.monads, interactive: true, liveEcho: true }), [doc.monads]);
  const css = useMemo(() => motionCss(doc), [doc]);
  useEchoMotion(svgRef, doc, playing);

  // Track the element size.
  useLayoutEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    let last = el.getBoundingClientRect();
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: r.width, h: r.height });
      if (!r.width || !last.width || (r.width === last.width && r.height === last.height)) return;
      // A panel opened or closed: a fitted view stays fitted, any other keeps its middle.
      const ui = useUiStore.getState();
      if (ui.viewport === fitted.current) ui.requestFit();
      else ui.setViewport({ ...ui.viewport, x: ui.viewport.x + (r.width - last.width) / 2, y: ui.viewport.y + (r.height - last.height) / 2 });
      last = r;
    });
    ro.observe(el);
    const r = el.getBoundingClientRect();
    setSize({ w: r.width, h: r.height });
    return () => ro.disconnect();
  }, []);

  // Fit on request (new doc, open doc, enter/exit monad).
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    const s = useDocStore.getState();
    const content = listBounds(s.doc, scopeChildren(s.doc, s.scope));
    const box = s.scope.kind === "doc" ? { x: 0, y: 0, w: s.doc.width, h: s.doc.height } : content ?? { x: -200, y: -200, w: 400, h: 400 };
    const cover = panelCover(useUiStore.getState().panel);
    fitted.current = fitViewport(box, r.width - cover, r.height);
    useUiStore.getState().setViewport(fitted.current);
  }, [fitRequest]);

  // On a narrow screen the panel covers part of the canvas without resizing it: keep a fitted view in the clear part.
  const panelOpen = useUiStore((s) => !!s.panel);
  useEffect(() => {
    const ui = useUiStore.getState();
    if (panelsOverlay() && fitted.current && ui.viewport === fitted.current) ui.requestFit();
  }, [panelOpen]);

  // --- input
  const pointers = useRef(new Map<number, PointerRec>());
  const mode = useRef<"none" | "tool" | "pan" | "pinch">("none");
  const toolPointer = useRef<number | null>(null);
  const penDown = useRef(false);
  const pinch = useRef<{ d0: number; c0: Pt; vp0: Viewport } | null>(null);
  const panStart = useRef<{ p: Pt; vp: Viewport } | null>(null);
  const multiTap = useRef<{ count: number; t0: number; moved: boolean } | null>(null);
  const lastTap = useRef<{ t: number; p: Pt; n: number }>({ t: 0, p: { x: 0, y: 0 }, n: 0 });
  const downTarget = useRef<Target | null>(null);
  /** Last time the Pencil was on the glass, to tell palms from two-finger taps. */
  const lastPenAt = useRef(0);
  /** Last event sent to the tool, replayed as "up" if iPadOS cancels the Pencil. */
  const lastToolEv = useRef<ToolEvent | null>(null);
  const spaceDown = useRef(false);

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.code === "Space" && !(e.target as HTMLElement).closest("input,textarea")) spaceDown.current = true;
    };
    const ku = (e: KeyboardEvent) => {
      if (e.code === "Space") spaceDown.current = false;
    };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    return () => {
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
    };
  }, []);

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toWorld = (p: Pt): Pt => {
    const v = useUiStore.getState().viewport;
    return { x: (p.x - v.x) / v.k, y: (p.y - v.y) / v.k };
  };

  const toolEvent = (e: React.PointerEvent | PointerEvent, target: Target, taps = 1): ToolEvent => {
    const screen = local(e);
    return {
      p: toWorld(screen),
      screen,
      pressure: e.pointerType === "pen" ? e.pressure : 0.5,
      pointerType: e.pointerType,
      target,
      taps,
      // The puck's Copy (held, or picked for the next drag) counts as Option/Alt.
      alt: e.altKey || useUiStore.getState().altHeld || useUiStore.getState().altLatched,
      // Holding the on-screen puck counts as Shift.
      shift: e.shiftKey || useUiStore.getState().modHeld,
      k: useUiStore.getState().viewport.k,
    };
  };

  const activeTool = () => TOOLS[useUiStore.getState().tool];

  const startPinch = () => {
    const pts = [...pointers.current.values()].filter((p) => p.type === "touch").slice(0, 2);
    if (pts.length < 2) return;
    const c0 = { x: (pts[0].cur.x + pts[1].cur.x) / 2, y: (pts[0].cur.y + pts[1].cur.y) / 2 };
    pinch.current = { d0: Math.hypot(pts[0].cur.x - pts[1].cur.x, pts[0].cur.y - pts[1].cur.y) || 1, c0, vp0: useUiStore.getState().viewport };
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    // Anything drawn before the saved document loads would be replaced by it.
    if (!useUiStore.getState().booted) return;
    const p = local(e);
    if (e.pointerType === "pen") lastPenAt.current = performance.now();
    // Palm rejection: ignore touches while the Pencil is on the glass.
    if (e.pointerType === "touch" && penDown.current) return;
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-ended pointer */
    }
    pointers.current.set(e.pointerId, { id: e.pointerId, type: e.pointerType, start: p, cur: p, t0: performance.now() });
    const touches = [...pointers.current.values()].filter((x) => x.type === "touch");

    if (e.pointerType === "touch") {
      // Count fingers that land together for two/three-finger taps.
      if (!multiTap.current || performance.now() - multiTap.current.t0 > 250 || touches.length === 1) {
        multiTap.current = { count: touches.length, t0: performance.now(), moved: false };
      } else multiTap.current.count = Math.max(multiTap.current.count, touches.length);

      if (touches.length >= 2) {
        if (mode.current === "tool" && toolPointer.current !== null && pointers.current.get(toolPointer.current)?.type === "touch") {
          activeTool().cancel?.();
        }
        mode.current = "pinch";
        startPinch();
        return;
      }
      const ui = useUiStore.getState();
      const t = readTarget(e.target as Element);
      // A finger on a shape or handle with the select tools manipulates it; elsewhere it pans.
      // With Move or Copy armed on the selection bar, a finger drags the selection from anywhere.
      const armed = ui.tool === "select" && (ui.selAction === "move" || ui.selAction === "copy") && useDocStore.getState().selection.length > 0;
      const grabs = armed || ((ui.tool === "select" || ui.tool === "direct") && (t.handle || t.topId));
      if (!ui.settings.fingerDraws && !grabs) {
        mode.current = "pan";
        panStart.current = { p, vp: ui.viewport };
        downTarget.current = readTarget(e.target as Element);
        return;
      }
    }

    if (e.button === 1 || (e.pointerType === "mouse" && spaceDown.current)) {
      mode.current = "pan";
      panStart.current = { p, vp: useUiStore.getState().viewport };
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.pointerType === "pen") {
      penDown.current = true;
      // A palm that landed first may have started a drag: the Pencil takes over from a clean slate.
      if (mode.current === "tool" && toolPointer.current !== null && toolPointer.current !== e.pointerId) activeTool().cancel?.();
      // Forget the palm's touches too, or a finger put down after the Pencil lifts would pinch with the resting palm.
      for (const t of touches) pointers.current.delete(t.id);
      panStart.current = null;
      pinch.current = null;
      downTarget.current = null;
      multiTap.current = null;
    }

    const now = performance.now();
    const lt = lastTap.current;
    const taps = now - lt.t < 320 && Math.hypot(p.x - lt.p.x, p.y - lt.p.y) < 24 ? lt.n + 1 : 1;
    lastTap.current = { t: now, p, n: taps };

    mode.current = "tool";
    toolPointer.current = e.pointerId;
    const target = readTarget(e.target as Element);
    const ev = toolEvent(e, target, taps);
    lastToolEv.current = ev;
    activeTool().down(ev);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rec = pointers.current.get(e.pointerId);
    const p = local(e);
    if (!rec) {
      // Apple Pencil hover (or mouse hover): previews only.
      if (e.pointerType !== "touch" && e.buttons === 0) activeTool().hover?.(toolEvent(e, { topId: null, leafId: null, copy: null, handle: null }));
      return;
    }
    rec.cur = p;
    if (multiTap.current && Math.hypot(p.x - rec.start.x, p.y - rec.start.y) > 12) multiTap.current.moved = true;

    if (mode.current === "pinch" && pinch.current) {
      const pts = [...pointers.current.values()].filter((x) => x.type === "touch").slice(0, 2);
      if (pts.length < 2) return;
      const { d0, c0, vp0 } = pinch.current;
      const d = Math.hypot(pts[0].cur.x - pts[1].cur.x, pts[0].cur.y - pts[1].cur.y);
      const c = { x: (pts[0].cur.x + pts[1].cur.x) / 2, y: (pts[0].cur.y + pts[1].cur.y) / 2 };
      const k = Math.max(0.02, Math.min(40, (vp0.k * d) / d0));
      const wx = (c0.x - vp0.x) / vp0.k;
      const wy = (c0.y - vp0.y) / vp0.k;
      useUiStore.getState().setViewport({ k, x: c.x - wx * k, y: c.y - wy * k });
      return;
    }
    if (mode.current === "pan" && panStart.current) {
      const { p: p0, vp } = panStart.current;
      useUiStore.getState().setViewport({ ...vp, x: vp.x + p.x - p0.x, y: vp.y + p.y - p0.y });
      return;
    }
    if (mode.current === "tool" && toolPointer.current === e.pointerId) {
      // Coalesced events give the full 240 Hz Pencil sample rate for smooth strokes.
      const native = e.nativeEvent as PointerEvent;
      const list = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
      const evs = list.length ? list : [native];
      if (e.pointerType === "pen") lastPenAt.current = performance.now();
      for (const native of evs) {
        const ev = toolEvent(native, { topId: null, leafId: null, copy: null, handle: null });
        lastToolEv.current = ev;
        activeTool().move(ev);
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const rec = pointers.current.get(e.pointerId);
    if (!rec) return;
    pointers.current.delete(e.pointerId);
    if (e.pointerType === "pen") {
      penDown.current = false;
      lastPenAt.current = performance.now();
    }
    const remainingTouches = [...pointers.current.values()].filter((x) => x.type === "touch").length;

    if (e.pointerType === "touch" && remainingTouches === 0 && multiTap.current) {
      const mt = multiTap.current;
      multiTap.current = null;
      // A palm resting while the Pencil works also lands as two quick, still
      // touches; that used to trigger undo and silently remove the last shape.
      const nearPencil = penDown.current || lastPenAt.current > mt.t0 - 600;
      const quick = performance.now() - mt.t0 < 350 && !mt.moved && !nearPencil;
      if (quick && mt.count === 2) {
        if (penUndo()) useUiStore.getState().showToast("Removed last pen point");
        else if (useDocStore.getState().past.length) {
          useDocStore.getState().undo();
          useUiStore.getState().showToast("Undo");
        }
        mode.current = "none";
        return;
      }
      if (quick && mt.count === 3) {
        useDocStore.getState().redo();
        useUiStore.getState().showToast("Redo");
        mode.current = "none";
        return;
      }
    }

    if (mode.current === "pinch") {
      if (remainingTouches < 2) {
        pinch.current = null;
        mode.current = "none";
      }
      return;
    }
    if (mode.current === "pan") {
      const moved = Math.hypot(rec.cur.x - rec.start.x, rec.cur.y - rec.start.y) > 8;
      mode.current = "none";
      panStart.current = null;
      // A finger tap with the select tools still selects.
      if (!moved && e.pointerType === "touch" && downTarget.current) {
        const t = useUiStore.getState().tool;
        if (t === "select" || t === "direct") {
          const ev = toolEvent(e, downTarget.current, 1);
          TOOLS[t].down(ev);
          TOOLS[t].up(ev);
        }
      }
      downTarget.current = null;
      return;
    }
    if (mode.current === "tool" && toolPointer.current === e.pointerId) {
      activeTool().up(toolEvent(e, { topId: null, leafId: null, copy: null, handle: null }));
      mode.current = "none";
      toolPointer.current = null;
    }
  };

  const onPointerCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    if (e.pointerType === "pen") {
      penDown.current = false;
      lastPenAt.current = performance.now();
    }
    if (mode.current === "tool" && toolPointer.current === e.pointerId) {
      // iPadOS can cancel a Pencil stroke mid-way (system gestures, Scribble).
      // Keep what was drawn instead of throwing the whole stroke away.
      if (e.pointerType === "pen" && lastToolEv.current) activeTool().up(lastToolEv.current);
      else activeTool().cancel?.();
      toolPointer.current = null;
      mode.current = "none";
    }
    if (pointers.current.size === 0) mode.current = "none";
  };

  // Trackpad / mouse wheel: pinch-zoom (ctrl) or two-finger scroll to pan.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const p = { x: e.clientX - r.left, y: e.clientY - r.top };
      const vp = useUiStore.getState().viewport;
      if (e.ctrlKey || e.metaKey) {
        const k = Math.max(0.02, Math.min(40, vp.k * Math.exp(-e.deltaY * 0.01)));
        const wx = (p.x - vp.x) / vp.k;
        const wy = (p.y - vp.y) / vp.k;
        useUiStore.getState().setViewport({ k, x: p.x - wx * k, y: p.y - wy * k });
      } else useUiStore.getState().setViewport({ ...vp, x: vp.x - e.deltaX, y: vp.y - e.deltaY });
    };
    // Safari's own pinch gesture would zoom the page; block it.
    const block = (e: Event) => e.preventDefault();
    el.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("gesturestart", block);
    document.addEventListener("gesturechange", block);
    return () => {
      el.removeEventListener("wheel", onWheel);
      document.removeEventListener("gesturestart", block);
      document.removeEventListener("gesturechange", block);
    };
  }, []);

  // Leaving a tool mid-gesture cancels it cleanly.
  useEffect(() => () => TOOLS[tool].cancel?.(), [tool]);

  return (
    <div className="canvas-wrap">
      <svg
        ref={svgRef}
        className={`canvas tool-${tool} ${playing ? "" : "rrs-paused"}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onContextMenu={(e) => e.preventDefault()}
      >
        {css && <style>{css}</style>}
        <MonadDefs monads={doc.monads} interactive echo="live" />
        <g transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.k})`}>
          {scope.kind === "doc" ? (
            <rect x={0} y={0} width={doc.width} height={doc.height} fill={doc.background ?? "#ffffff"} className="artboard" />
          ) : (
            <g className="monad-origin">
              <line x1={-20 / viewport.k} x2={20 / viewport.k} y1={0} y2={0} />
              <line y1={-20 / viewport.k} y2={20 / viewport.k} x1={0} x2={0} />
            </g>
          )}
          <g data-scene-root="">
            <SceneNodes nodes={nodes} ctx={ctx} />
          </g>
        </g>
        <Overlays size={size} />
      </svg>
      <SelectionBar size={size} hasPuck={hasTouch} />
      {hasTouch && <ModifierPuck />}
    </div>
  );
}

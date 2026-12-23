// A small bar of actions that floats beside whatever is selected.
//   Move   tap, then drag anywhere to move the selection, even if it is tiny or buried
//   Copy   tap, then drag anywhere to pull out one copy
//   Order  opens a slider that runs from back to front, with the artwork updating live
// Move and Copy can also be dragged straight off the button. Works the same with
// Pencil, finger and mouse, and hides while something is being dragged.
import { useEffect, useMemo, useRef } from "react";
import { useDocStore } from "../store/docStore";
import { panelCover, useUiStore } from "../store/uiStore";
import { selectionFrame, selectTool, modifierHandles } from "../tools/selectTool";
import { useOverlay, type ToolEvent } from "../tools/types";
import { scopeChildren, withScopeChildren, type ZMove } from "../model/tree";
import { placeInStack, stackOf, type Stack } from "../model/stack";
import { Icon } from "../ui/icons";
import { clampPuck, PUCK_SIZE } from "./ModifierPuck";

const BAR = { w: 248, h: 60 };
const BAR_ORDER = { w: 312, h: 124 };
const EDGE = 8;
/** Clear of the corner handles below the frame, and of the rotate knob above it. */
const GAP_BELOW = 22;
const GAP_ABOVE = 58;
const DRAG_PX = 6;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Where the bar goes: under the selection, else above it, else the closest spot on screen. */
export function placeBar(frame: Rect, bar: { w: number; h: number }, area: Rect, avoid: Rect[]): { x: number; y: number } {
  const clampX = (x: number) => Math.max(area.x + EDGE, Math.min(area.x + area.w - bar.w - EDGE, x));
  const minY = area.y + EDGE;
  const maxY = area.y + area.h - bar.h - EDGE;
  const x = clampX(frame.x + frame.w / 2 - bar.w / 2);
  const below = frame.y + frame.h + GAP_BELOW;
  const above = frame.y - GAP_ABOVE - bar.h;
  const spots = [below, above].filter((y) => y >= minY && y <= maxY);
  const clear = (p: { x: number; y: number }) => !avoid.some((r) => hits({ ...p, ...bar }, r));
  for (const y of spots) if (clear({ x, y })) return { x, y };
  // Something is in the way (the puck, a ring center): slide sideways past it.
  for (const y of [...spots, Math.max(minY, Math.min(maxY, below))])
    for (const r of avoid)
      for (const cx of [r.x + r.w + EDGE, r.x - bar.w - EDGE]) {
        const p = { x: clampX(cx), y };
        if (clear(p)) return p;
      }
  return { x, y: spots[0] ?? Math.max(minY, Math.min(maxY, below)) };
}

export function SelectionBar({ size, hasPuck }: { size: { w: number; h: number }; hasPuck: boolean }) {
  const doc = useDocStore((s) => s.doc);
  const scope = useDocStore((s) => s.scope);
  const selection = useDocStore((s) => s.selection);
  const tool = useUiStore((s) => s.tool);
  const vp = useUiStore((s) => s.viewport);
  const action = useUiStore((s) => s.selAction);
  const settings = useUiStore((s) => s.settings);
  const panel = useUiStore((s) => s.panel);
  const dragging = useOverlay((s) => s.dragging);
  const setAction = useUiStore((s) => s.setSelAction);

  // Nothing selected, nothing armed.
  useEffect(() => {
    if (!selection.length) setAction(null);
  }, [selection, setAction]);

  const frame = tool === "select" && selection.length ? selectionFrame(doc, selection, scope) : null;
  if (!frame) return null;

  const f: Rect = { x: frame.x * vp.k + vp.x, y: frame.y * vp.k + vp.y, w: frame.w * vp.k, h: frame.h * vp.k };
  if (!hits(f, { x: 0, y: 0, ...size })) return null;

  const r = panelCover(panel);
  const bar = action === "order" ? BAR_ORDER : BAR;
  const roomy = size.w - r >= bar.w + EDGE * 2;
  const top = scope.kind === "monad" ? 112 : 60; // the action bar, and the "Editing monad" banner above it
  const area = { x: 0, y: top, w: roomy ? size.w - r : size.w, h: size.h - top };

  const avoid: Rect[] = modifierHandles(doc, selection).map((h) => ({ x: h.p.x * vp.k + vp.x - 18, y: h.p.y * vp.k + vp.y - 18, w: 36, h: 36 }));
  if (hasPuck) avoid.push({ x: clampPuck(settings.puckX * size.w, size.w), y: clampPuck(settings.puckY * size.h, size.h), w: PUCK_SIZE, h: PUCK_SIZE });
  const pos = placeBar(f, bar, area, avoid);

  return (
    <div
      className={dragging ? "sel-bar away" : "sel-bar"}
      style={{ left: pos.x, top: pos.y, width: bar.w, height: bar.h }}
      role="toolbar"
      aria-label="Selection actions"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="sel-row">
        <DragButton kind="move" label="Move" icon={<Icon.move />} />
        <DragButton kind="copy" label="Copy" icon={<Icon.copy />} />
        <button className={action === "order" ? "on" : ""} aria-pressed={action === "order"} title="Change the layer order" onClick={() => setAction(action === "order" ? null : "order")}>
          <Icon.layers />
          <span>Order</span>
        </button>
        <button title="Delete" onClick={() => useDocStore.getState().deleteSelection()}>
          <Icon.trash />
          <span>Delete</span>
        </button>
      </div>
      {action === "order" && <OrderControl />}
    </div>
  );
}

/** Tap to arm the action for the next drag on the canvas, or drag right off the button. */
function DragButton({ kind, label, icon }: { kind: "move" | "copy"; label: string; icon: JSX.Element }) {
  const on = useUiStore((s) => s.selAction === kind);
  const g = useRef<{ id: number; x: number; y: number; dragging: boolean; canvas: DOMRect } | null>(null);

  const toolEvent = (e: React.PointerEvent, x = e.clientX, y = e.clientY): ToolEvent => {
    const ui = useUiStore.getState();
    const { left, top } = g.current!.canvas;
    const screen = { x: x - left, y: y - top };
    const v = ui.viewport;
    return {
      p: { x: (screen.x - v.x) / v.k, y: (screen.y - v.y) / v.k },
      screen,
      pressure: 0.5,
      pointerType: e.pointerType,
      target: { topId: null, leafId: null, copy: null, handle: `sel:${kind}` },
      taps: 1,
      alt: e.altKey || ui.altHeld || ui.altLatched,
      shift: e.shiftKey || ui.modHeld,
      k: v.k,
    };
  };

  const toggle = () => {
    const ui = useUiStore.getState();
    ui.setSelAction(on ? null : kind);
    if (!on) ui.showToast(kind === "move" ? "Drag anywhere to move the selection." : "Drag anywhere to pull out a copy.");
  };

  return (
    <button
      className={on ? "on" : ""}
      aria-pressed={on}
      title={kind === "move" ? "Move: tap, then drag anywhere. Or drag from here." : "Copy: tap, then drag anywhere. Or drag from here."}
      onPointerDown={(e) => {
        if (g.current || e.button !== 0) return;
        const canvas = e.currentTarget.closest(".canvas-wrap")!.getBoundingClientRect();
        g.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dragging: false, canvas };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* synthetic or already-ended pointer */
        }
      }}
      onPointerMove={(e) => {
        const s = g.current;
        if (!s || s.id !== e.pointerId) return;
        if (!s.dragging) {
          if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < DRAG_PX) return;
          s.dragging = true;
          selectTool.down(toolEvent(e, s.x, s.y));
        }
        selectTool.move(toolEvent(e));
      }}
      onPointerUp={(e) => {
        const s = g.current;
        if (!s || s.id !== e.pointerId) return;
        if (s.dragging) selectTool.up(toolEvent(e));
        else toggle();
        g.current = null;
      }}
      onPointerCancel={(e) => {
        const s = g.current;
        if (!s || s.id !== e.pointerId) return;
        if (s.dragging) selectTool.cancel?.();
        g.current = null;
      }}
      // Pointer taps are handled above; this is the keyboard.
      onClick={(e) => e.detail === 0 && toggle()}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

export function OrderControl() {
  const doc = useDocStore((s) => s.doc);
  const scope = useDocStore((s) => s.scope);
  const selection = useDocStore((s) => s.selection);
  const stack = useMemo(() => stackOf(doc, scopeChildren(doc, scope), selection), [doc, scope, selection]);
  const drag = useRef<{ id: number; stack: Stack } | null>(null);
  const track = useRef<HTMLDivElement>(null);

  // Closed mid-drag (undo, a deleted layer): keep what was done as one step.
  useEffect(
    () => () => {
      if (drag.current) useDocStore.getState().endGesture();
    },
    []
  );

  const n = stack?.others.length ?? 0;
  const at = stack?.position ?? 0;

  const goTo = (position: number, z: ZMove, run?: string) => {
    const ds = useDocStore.getState();
    if (!stack) return ds.zOrder(z); // layers from several groups: each moves within its own
    ds.commit((d) => withScopeChildren(d, ds.scope, placeInStack(scopeChildren(d, ds.scope), stack, position)), run);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const to = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, Home: 0, End: n }[e.key];
    if (to === undefined) return;
    // The app's own arrow keys would nudge the artwork as well.
    e.preventDefault();
    e.stopPropagation();
    if (!drag.current) goTo(Math.max(0, Math.min(n, to)), "forward", "order");
  };

  const slideTo = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    const ds = useDocStore.getState();
    // Undo may have closed the step mid-drag: start a new one, from the layers as they are now.
    if (!ds.gestureBase) {
      const now = stackOf(ds.doc, scopeChildren(ds.doc, ds.scope), ds.selection);
      if (!now) return;
      drag.current!.stack = now;
      ds.beginGesture();
    }
    const s = drag.current!.stack;
    const position = Math.round(t * s.others.length);
    ds.live((d) => (position === s.position ? d : withScopeChildren(d, ds.scope, placeInStack(scopeChildren(d, ds.scope), s, position))));
  };

  const finish = (e: React.PointerEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    useDocStore.getState().endGesture();
  };

  const pct = n ? (at / n) * 100 : 50;
  const lone = !stack && selection.length === 1;
  const where = at === 0 ? "At the back" : at === n ? "In front" : `In front of ${at} of ${n}`;
  return (
    <div className="sel-order">
      <button title="One layer back" disabled={lone || (!!stack && at === 0)} onClick={() => goTo(at - 1, "backward")}>
        <Icon.back />
        <span>Back</span>
      </button>
      {stack ? (
        <div
          className="sel-slider"
          role="slider"
          aria-label="Layer order, back to front"
          aria-valuemin={0}
          aria-valuemax={n}
          aria-valuenow={at}
          aria-valuetext={where}
          tabIndex={0}
          onKeyDown={onKey}
          onPointerDown={(e) => {
            if (drag.current || e.button !== 0) return;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* synthetic or already-ended pointer */
            }
            drag.current = { id: e.pointerId, stack };
            slideTo(e.clientX);
          }}
          onPointerMove={(e) => drag.current?.id === e.pointerId && slideTo(e.clientX)}
          onPointerUp={finish}
          onPointerCancel={finish}
        >
          <div className="sel-track" ref={track}>
            {n <= 16 && Array.from({ length: n + 1 }, (_, i) => <i key={i} style={{ left: `${(i / n) * 100}%` }} />)}
            <b style={{ left: `${pct}%` }} />
          </div>
          <em>{where}</em>
        </div>
      ) : (
        <span className="sel-note">{lone ? "The only layer here" : "Each layer moves within its own group"}</span>
      )}
      <button title="One layer forward" disabled={lone || (!!stack && at === n)} onClick={() => goTo(at + 1, "forward")}>
        <Icon.front />
        <span>Forward</span>
      </button>
    </div>
  );
}

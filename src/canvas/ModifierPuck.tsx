// The modifier puck: an on-screen Shift key for iPad.
//   hold it with a finger  -> Shift while held (taps with the Pencil add to the selection)
//   quick tap              -> latch multi-select on / off (same as the rail's Multi button)
//   drag it               -> move it anywhere on the canvas (position is remembered)
// Lives outside the canvas SVG, so the canvas's palm rejection and finger
// gestures never see the finger resting on it.
import { useRef, useState, useEffect } from "react";
import { useUiStore } from "../store/uiStore";

const SIZE = 64;
const DRAG_START = 14;
const TAP_MS = 260;

export function ModifierPuck() {
  const held = useUiStore((s) => s.modHeld);
  const latched = useUiStore((s) => s.multi);
  const px = useUiStore((s) => s.settings.puckX);
  const py = useUiStore((s) => s.settings.puckY);
  const ref = useRef<HTMLDivElement>(null);
  const g = useRef<{ id: number; start: { x: number; y: number }; t0: number; dragging: boolean; parent: DOMRect } | null>(null);
  const [live, setLive] = useState<{ x: number; y: number } | null>(null);
  const [parentSize, setParentSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const ro = new ResizeObserver(() => setParentSize({ w: parent.clientWidth, h: parent.clientHeight }));
    ro.observe(parent);
    setParentSize({ w: parent.clientWidth, h: parent.clientHeight });
    return () => ro.disconnect();
  }, []);

  // A lost finger (app switch, system gesture) must never leave Shift stuck on.
  useEffect(() => {
    const release = () => {
      g.current = null;
      useUiStore.getState().setModHeld(false);
    };
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", release);
    return () => {
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", release);
    };
  }, []);

  const clamp = (v: number, max: number) => Math.max(4, Math.min(max - SIZE - 4, v));
  const left = live?.x ?? clamp(px * parentSize.w, parentSize.w);
  const top = live?.y ?? clamp(py * parentSize.h, parentSize.h);

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (g.current) return;
    const parent = ref.current!.parentElement!.getBoundingClientRect();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    g.current = { id: e.pointerId, start: { x: e.clientX, y: e.clientY }, t0: performance.now(), dragging: false, parent };
    useUiStore.getState().setModHeld(true);
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = g.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.start.x;
    const dy = e.clientY - s.start.y;
    if (!s.dragging && Math.hypot(dx, dy) > DRAG_START) {
      s.dragging = true;
      useUiStore.getState().setModHeld(false);
    }
    if (s.dragging) {
      setLive({
        x: clamp(e.clientX - s.parent.left - SIZE / 2, s.parent.width),
        y: clamp(e.clientY - s.parent.top - SIZE / 2, s.parent.height),
      });
    }
  };

  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = g.current;
    if (!s || s.id !== e.pointerId) return;
    g.current = null;
    const ui = useUiStore.getState();
    ui.setModHeld(false);
    if (s.dragging && live) {
      ui.setSettings({ puckX: live.x / s.parent.width, puckY: live.y / s.parent.height });
      setLive(null);
    } else if (!s.dragging && performance.now() - s.t0 < TAP_MS && e.type === "pointerup") {
      const next = !ui.multi;
      ui.setMulti(next);
      ui.showToast(next ? "Multi-select on. Tap the puck again to turn it off." : "Multi-select off");
    }
  };

  const cls = `mod-puck${held ? " held" : ""}${latched ? " latched" : ""}${live ? " moving" : ""}`;
  return (
    <div
      ref={ref}
      className={cls}
      style={{ left, top, width: SIZE, height: SIZE }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onContextMenu={(e) => e.preventDefault()}
      title="Hold for Shift (multi-select). Tap to keep it on. Drag to move."
      role="button"
      aria-pressed={held || latched}
    >
      <svg viewBox="0 0 24 24" width={26} height={26} aria-hidden>
        <path d="M12 3 3.5 12H8v8h8v-8h4.5z" fill={held || latched ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" />
      </svg>
      {latched && <i className="mod-puck-lock" />}
    </div>
  );
}

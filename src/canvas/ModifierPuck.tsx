// The modifier puck: on-screen modifier keys for iPad, in one control (the same idea as the
// touch shortcut in Illustrator on iPad).
//   hold its centre         -> Shift while held: add to the selection, perfect squares and
//                              circles, keep proportions
//   slide to the ring       -> Option (Copy): drag a copy out of a shape, break a handle. Works
//                              while held, and stays on after letting go until one drag uses it
//   quick tap               -> latch multi-select on / off (same as the rail's Multi button),
//                              or turn a waiting Copy off
//   drag it past the ring   -> move it anywhere on the canvas (position is remembered)
// Safari on iPad delivers either touch or Pencil, never both: with a finger resting here the
// Pencil does nothing. So everything on the puck must also work after the finger lifts.
// Lives outside the canvas SVG, so the canvas's palm rejection and finger
// gestures never see the finger resting on it.
import { useRef, useState, useEffect } from "react";
import { useUiStore } from "../store/uiStore";

export const PUCK_SIZE = 64;
const SIZE = PUCK_SIZE;
/** How far the finger slides from where it landed to reach the outer ring, and to leave it. */
const RING_IN = 26;
const RING_OUT = 78;
const TAP_MS = 260;

/** Keeps the puck fully on the canvas along one axis, also after the canvas got smaller. */
export const clampPuck = (v: number, max: number) => Math.max(4, Math.min(max - SIZE - 4, v));

export function ModifierPuck() {
  const held = useUiStore((s) => s.modHeld);
  const alt = useUiStore((s) => s.altHeld || s.altLatched);
  const [pressed, setPressed] = useState(false);
  const latched = useUiStore((s) => s.multi);
  const px = useUiStore((s) => s.settings.puckX);
  const py = useUiStore((s) => s.settings.puckY);
  const ref = useRef<HTMLDivElement>(null);
  const g = useRef<{ id: number; start: { x: number; y: number }; t0: number; dragging: boolean; wasLatched: boolean; parent: DOMRect } | null>(null);
  const liveRef = useRef<{ x: number; y: number } | null>(null);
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
      useUiStore.getState().setAltHeld(false);
      setPressed(false);
    };
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", release);
    return () => {
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", release);
    };
  }, []);

  const left = live?.x ?? clampPuck(px * parentSize.w, parentSize.w);
  const top = live?.y ?? clampPuck(py * parentSize.h, parentSize.h);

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
    g.current = { id: e.pointerId, start: { x: e.clientX, y: e.clientY }, t0: performance.now(), dragging: false, wasLatched: useUiStore.getState().altLatched, parent };
    useUiStore.getState().setAltLatched(false);
    useUiStore.getState().setModHeld(true);
    setPressed(true);
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = g.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.start.x;
    const dy = e.clientY - s.start.y;
    const dist = Math.hypot(dx, dy);
    const ui = useUiStore.getState();
    if (!s.dragging && dist > RING_OUT) {
      s.dragging = true;
      ui.setModHeld(false);
      ui.setAltHeld(false);
      setPressed(false);
    } else if (!s.dragging) {
      // Centre is Shift, the ring around it is Option. Sliding back returns to Shift.
      const ring = dist > RING_IN;
      if (ring !== ui.altHeld) {
        ui.setAltHeld(ring);
        ui.setModHeld(!ring);
      }
    }
    if (s.dragging) {
      const next = {
        x: clampPuck(e.clientX - s.parent.left - SIZE / 2, s.parent.width),
        y: clampPuck(e.clientY - s.parent.top - SIZE / 2, s.parent.height),
      };
      liveRef.current = next;
      setLive(next);
    }
  };

  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = g.current;
    if (!s || s.id !== e.pointerId) return;
    g.current = null;
    const ui = useUiStore.getState();
    const wasAlt = ui.altHeld;
    ui.setModHeld(false);
    ui.setAltHeld(false);
    setPressed(false);
    const dropPos = liveRef.current;
    liveRef.current = null;
    if (s.dragging && dropPos) {
      ui.setSettings({ puckX: dropPos.x / s.parent.width, puckY: dropPos.y / s.parent.height });
      setLive(null);
    } else if (wasAlt) {
      // Also when iPadOS takes the finger away because the Pencil arrived.
      if (!ui.altUsed) {
        ui.setAltLatched(true);
        ui.showToast("Copy is on for the next drag. Tap the puck to turn it off.");
      }
    } else if (!s.dragging && performance.now() - s.t0 < TAP_MS && e.type === "pointerup") {
      if (s.wasLatched) {
        ui.showToast("Copy off");
        return;
      }
      const next = !ui.multi;
      ui.setMulti(next);
      ui.showToast(next ? "Multi-select on. Tap the puck again to turn it off." : "Multi-select off");
    }
  };

  const cls = `mod-puck${held ? " held" : ""}${alt ? " alt" : ""}${latched ? " latched" : ""}${live ? " moving" : ""}`;
  const ring = (RING_OUT - 8) * 2;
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
      title="Slide outward and let go, then drag a shape to copy it. Tap to keep multi-select on. Hold for Shift. Drag far to move."
      role="button"
      aria-pressed={held || alt || latched}
    >
      {pressed && (
        <span className="mod-puck-ring" style={{ width: ring, height: ring }} aria-hidden>
          <b>Copy</b>
        </span>
      )}
      {alt ? (
        <svg viewBox="0 0 24 24" width={26} height={26} aria-hidden>
          <rect x="8.5" y="8.5" width="11" height="11" rx="2.2" fill="currentColor" stroke="currentColor" strokeWidth={1.8} />
          <path d="M5.5 15.5h-.3A1.7 1.7 0 0 1 3.5 13.800V5.2a1.700 1.700 0 0 1 1.700-1.700h8.600a1.700 1.700 0 0 1 1.700 1.700v.3" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width={26} height={26} aria-hidden>
          <path d="M12 3 3.5 12H8v8h8v-8h4.5z" fill={held || latched ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" />
        </svg>
      )}
      {latched && <i className="mod-puck-lock" />}
    </div>
  );
}

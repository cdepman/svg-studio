// Dragging a monad out of the panel and onto the canvas, with Pencil, finger or mouse.
// HTML5 drag and drop is unreliable with touch, so this follows the pointer itself.
//   mouse          drag starts as soon as it moves
//   finger/Pencil  pull sideways, or hold briefly and drag any way; up and down scrolls the panel
import { useEffect, useRef } from "react";
import { create } from "zustand";
import type { Monad, Pt } from "../model/types";
import type { LibraryItem } from "../io/library";
import { itemDoc, itemThumbnail } from "../io/library";
import { listBounds, placeScale } from "../model/bounds";
import { useDocStore } from "../store/docStore";
import { panelCover, panelsOverlay, useUiStore } from "../store/uiStore";
import { useOverlay } from "../tools/types";
import { placeItem, placeMonadAt } from "./fileActions";

/** Something the panel can place: a monad of the open design, or one kept outside it. */
export type Piece = { kind: "doc"; monad: Monad } | { kind: "item"; item: LibraryItem };

interface Placing {
  piece: Piece | null;
  x: number;
  y: number;
  /** The pointer is over the canvas, so letting go places it. */
  over: boolean;
  /** The pointer has left the panel once: where the panel covers the canvas, it steps aside. */
  out: boolean;
}

export const usePlacing = create<Placing>(() => ({ piece: null, x: 0, y: 0, over: false, out: false }));

const MOUSE_PX = 4;
const PULL_PX = 8;
const HOLD_MS = 260;

export function canvasRect(): DOMRect | null {
  return document.querySelector(".canvas-wrap")?.getBoundingClientRect() ?? null;
}

const inside = (r: DOMRect | null | undefined, x: number, y: number) => !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

export function clientToWorld(x: number, y: number): Pt {
  const r = canvasRect();
  const v = useUiStore.getState().viewport;
  return { x: (x - (r?.left ?? 0) - v.x) / v.k, y: (y - (r?.top ?? 0) - v.y) / v.k };
}

export function placePiece(piece: Piece, at: Pt): boolean {
  // Drawn before the saved design loads, it would be lost.
  if (!useUiStore.getState().booted) return false;
  return piece.kind === "doc" ? placeMonadAt(piece.monad.id, at) : placeItem(piece.item, at);
}

/** A tap places in the middle of what is on screen, stepping aside from copies already there. */
export function placeInView(piece: Piece) {
  const r = canvasRect();
  if (!r) return;
  const cover = panelCover(useUiStore.getState());
  const at = clientToWorld(r.left + cover.l + (r.width - cover.l - cover.r) / 2, r.top + r.height / 2);
  const step = 36 / useUiStore.getState().viewport.k;
  const taps = tapOffset(at);
  placePiece(piece, { x: at.x + taps * step, y: at.y + taps * step });
}

let tapRun = { x: NaN, y: NaN, n: 0 };
function tapOffset(at: Pt): number {
  const same = Math.hypot(at.x - tapRun.x, at.y - tapRun.y) < 1;
  tapRun = { ...at, n: same ? (tapRun.n + 1) % 8 : 0 };
  return tapRun.n;
}

/** Pointer handlers for a tile in the panel. A press that never becomes a drag stays a tap. */
export function useDragToPlace(piece: Piece | null) {
  const stop = useRef<(() => void) | null>(null);
  const dragged = useRef(false);
  useEffect(() => () => stop.current?.(), []);

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    dragged.current = false;
    if (!piece || stop.current || e.button !== 0 || !e.isPrimary) return;
    const el = e.currentTarget;
    const id = e.pointerId;
    const from = { x: e.clientX, y: e.clientY };
    let last = from;
    let live = false;
    const panel = el.closest(".layers-panel");
    const mouse = e.pointerType === "mouse";

    const show = (x: number, y: number) => {
      const p = usePlacing.getState();
      const overPanel = inside(panel?.getBoundingClientRect(), x, y);
      const out = p.out || !overPanel;
      usePlacing.setState({ x, y, out, over: inside(canvasRect(), x, y) && (!overPanel || (out && panelsOverlay())) });
    };
    const begin = () => {
      live = true;
      dragged.current = true;
      try {
        el.setPointerCapture(id);
      } catch {
        /* synthetic or already-ended pointer */
      }
      usePlacing.setState({ piece, out: false, over: false });
      useOverlay.getState().set({ dragging: true });
      show(last.x, last.y);
    };
    const hold = mouse ? undefined : setTimeout(begin, HOLD_MS);

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      last = { x: ev.clientX, y: ev.clientY };
      if (!live) {
        const dx = Math.abs(last.x - from.x);
        const dy = Math.abs(last.y - from.y);
        if (mouse ? Math.hypot(dx, dy) > MOUSE_PX : dx > PULL_PX && dx > dy) {
          clearTimeout(hold);
          begin();
        } else if (!mouse && dy > PULL_PX) end();
        return;
      }
      show(last.x, last.y);
    };
    const end = () => {
      clearTimeout(hold);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
      if (!live) return;
      live = false;
      usePlacing.setState({ piece: null, over: false, out: false });
      useOverlay.getState().set({ dragging: false });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (live) show(ev.clientX, ev.clientY);
      const drop = live && usePlacing.getState().over;
      end();
      if (drop) placePiece(piece, clientToWorld(ev.clientX, ev.clientY));
    };
    const cancel = (ev: PointerEvent) => ev.pointerId === id && end();
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !live) return;
      ev.preventDefault();
      ev.stopPropagation();
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    stop.current = end;
  };

  const onClick = () => {
    if (dragged.current) dragged.current = false;
    else if (piece) placeInView(piece);
  };
  return { onPointerDown, onClick };
}

/** Once a monad is picked up, the panel must not scroll under it. Safari only honors a listener that was there from the start. */
export function useNoScrollWhilePlacing(ref: React.RefObject<HTMLElement>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const block = (e: TouchEvent) => {
      if (usePlacing.getState().piece && e.cancelable) e.preventDefault();
    };
    el.addEventListener("touchmove", block, { passive: false });
    return () => el.removeEventListener("touchmove", block);
  }, [ref]);
}

// --- Pictures ---------------------------------------------------------------

const pictures = new Map<string, string>();
/** As an image, so ids inside the SVG can't clash with the canvas. */
function itemPicture(item: LibraryItem): string {
  const key = `${item.id}:${item.updatedAt}`;
  let src = pictures.get(key);
  if (src === undefined) {
    try {
      src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(itemThumbnail(item))}`;
    } catch {
      src = "";
    }
    pictures.set(key, src);
  }
  return src;
}

/** The picture of a piece. Its margin is the same 6% that itemDoc adds. */
export function PieceArt({ piece }: { piece: Piece }) {
  const monads = useDocStore((s) => s.doc.monads);
  if (piece.kind === "item") {
    const src = itemPicture(piece.item);
    return src ? <img src={src} alt="" draggable={false} /> : null;
  }
  const box = listBounds({ monads } as never, piece.monad.children);
  if (!box) return null;
  const pad = Math.max(box.w, box.h) * 0.06;
  return (
    <svg viewBox={`${box.x - pad} ${box.y - pad} ${box.w + pad * 2} ${box.h + pad * 2}`}>
      <use href={`#mo-${piece.monad.id}`} />
    </svg>
  );
}

const CHIP = 84;

/** What is being dragged, under the pointer. Over the canvas it shows at the size it will land. */
export function PlacingGhost() {
  const { piece, x, y, over } = usePlacing();
  const k = useUiStore((s) => s.viewport.k);
  if (!piece) return null;
  const doc = useDocStore.getState().doc;
  const placed = piece.kind === "doc" ? doc : { ...doc, monads: itemDoc(piece.item).monads };
  const box = listBounds(placed, piece.kind === "doc" ? piece.monad.children : piece.item.monad.children) ?? { x: 0, y: 0, w: 100, h: 100 };
  const pad = Math.max(box.w, box.h) * 0.06;
  const w = box.w + pad * 2;
  const h = box.h + pad * 2;
  const s = over ? placeScale(box, doc) * k : CHIP / Math.max(w, h);
  return (
    <div className={over ? "placing-ghost over" : "placing-ghost"} style={{ left: x, top: y, width: w * s, height: h * s }}>
      <PieceArt piece={piece} />
    </div>
  );
}

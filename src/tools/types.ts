import { create } from "zustand";
import type { Pt, Seg, Subpath } from "../model/types";

export interface Target {
  /** Top-level node in the current scope under the pointer. */
  topId: string | null;
  /** Innermost node under the pointer. */
  leafId: string | null;
  /** Which modifier copy was hit (0 = the source). */
  copy: number | null;
  /** An overlay handle, e.g. "scale:nw", "rotate", "radial:<modId>", "anchor:<sub>:<i>". */
  handle: string | null;
}

export interface ToolEvent {
  /** Point in scope space (world). */
  p: Pt;
  screen: Pt;
  pressure: number;
  pointerType: string;
  target: Target;
  /** Taps within 300 ms and 20 px count up. */
  taps: number;
  alt: boolean;
  shift: boolean;
  /** Screen pixels per world unit. */
  k: number;
}

export interface Tool {
  down(e: ToolEvent): void;
  move(e: ToolEvent): void;
  up(e: ToolEvent): void;
  hover?(e: ToolEvent): void;
  cancel?(): void;
}

/** Transient previews tools draw while a gesture is in progress. */
export interface OverlayState {
  stroke: { pts: Pt[]; closed: boolean; width: number } | null;
  marquee: { a: Pt; b: Pt } | null;
  pen: { segs: Seg[]; hover: Pt | null; dragOut: Pt | null } | null;
  shape: Subpath | null;
  hover: Pt | null;
  /** A select-tool drag is under way, so floating controls get out of the way. */
  dragging: boolean;
  set(p: Partial<Omit<OverlayState, "set">>): void;
}

export const useOverlay = create<OverlayState>((set) => ({
  stroke: null,
  marquee: null,
  pen: null,
  shape: null,
  hover: null,
  dragging: false,
  set: (p) => set(p),
}));

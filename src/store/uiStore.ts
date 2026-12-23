// Editor UI state that is not part of the document: tool, viewport, panels,
// tool settings, playback. Tool settings persist per device in localStorage.
import { create } from "zustand";

export type Tool = "select" | "direct" | "pencil" | "pen" | "shape";
export type PencilMode = "shape" | "brush" | "line";
export type ShapeKind = "ellipse" | "rect" | "star" | "polygon";

export interface Viewport {
  x: number;
  y: number;
  k: number;
}

/** Narrow screens (small iPads in portrait, Split View): the panel lies over the canvas. Same width as in styles.css. */
export function panelsOverlay(): boolean {
  return typeof window !== "undefined" && window.innerWidth <= 900;
}

/** How much of the canvas an open panel covers on the right. Width as in styles.css. */
export function panelCover(panel: PanelTab | null): number {
  return panel && panelsOverlay() ? 320 : 0;
}

export interface AnchorRef {
  nodeId: string;
  sub: number;
  index: number;
}

/** The tabs down the right edge. */
export type PanelTab = "monads" | "layers" | "style" | "document";

interface Settings {
  pencilMode: PencilMode;
  /** Curve-fit tolerance in screen pixels; higher = smoother, fewer anchors. */
  smoothing: number;
  brushSize: number;
  pressure: boolean;
  lineWidth: number;
  shapeKind: ShapeKind;
  starPoints: number;
  fill: string;
  stroke: string;
  /** One finger draws (true) or pans (false). Pencil always draws. */
  fingerDraws: boolean;
  /** Modifier puck position as fractions of the canvas (0..1). */
  puckX: number;
  puckY: number;
}

const DEFAULTS: Settings = {
  pencilMode: "shape",
  smoothing: 3,
  brushSize: 16,
  pressure: true,
  lineWidth: 4,
  shapeKind: "ellipse",
  starPoints: 6,
  fill: "#e0607e",
  stroke: "#1d1f2b",
  fingerDraws: false,
  puckX: 0.05,
  puckY: 0.8,
};

const KEY = "rrs2.settings";

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    /* private mode or blocked storage: defaults are fine */
  }
  return DEFAULTS;
}

/** What the bar beside the selection is doing: the next canvas drag moves or copies, or the order slider is open. */
export type SelAction = "move" | "copy" | "order" | null;

export interface UiStore {
  tool: Tool;
  viewport: Viewport;
  settings: Settings;
  /** Multi-select latched on (rail button or a quick tap on the puck). */
  multi: boolean;
  /** A finger is holding the modifier puck: acts like Shift while held. */
  modHeld: boolean;
  /** The puck's outer ring is held: Option/Alt (drag out a copy, break a handle). */
  altHeld: boolean;
  selAction: SelAction;
  /** Copy was picked on the puck and the finger lifted: Option stays on for the next drag.
   *  Safari on iPad ignores the Pencil while a finger is down, so holding can't work with it. */
  altLatched: boolean;
  /** Option was already used during the current press of the puck. */
  altUsed: boolean;
  playing: boolean;
  /** The open tab on the right, or null when the panel is closed. */
  panel: PanelTab | null;
  galleryOpen: boolean;
  /** The primary selected point (its handles show); last one tapped. */
  anchor: AnchorRef | null;
  /** Every selected point, including the primary. */
  anchors: AnchorRef[];
  toast: string | null;
  /** Bumped to ask the canvas to fit content in view. */
  fitRequest: number;
  /** The saved document has loaded; drawing before this would be overwritten. */
  booted: boolean;
  /** A new version of the app is downloaded and waiting to be applied. */
  updateReady: boolean;

  setTool(t: Tool): void;
  setViewport(v: Viewport): void;
  setSettings(p: Partial<Settings>): void;
  setMulti(v: boolean): void;
  setModHeld(v: boolean): void;
  setAltHeld(v: boolean): void;
  setSelAction(a: SelAction): void;
  setAltLatched(v: boolean): void;
  /** A drag used Option: turn the latched Copy off again. */
  spendAlt(): void;
  setPlaying(v: boolean): void;
  setGalleryOpen(v: boolean): void;
  setPanel(panel: PanelTab | null): void;
  setAnchor(a: AnchorRef | null): void;
  setAnchors(list: AnchorRef[], primary?: AnchorRef | null): void;
  showToast(msg: string): void;
  requestFit(): void;
  setBooted(v: boolean): void;
  setUpdateReady(v: boolean): void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useUiStore = create<UiStore>((set, get) => ({
  tool: "select",
  viewport: { x: 0, y: 0, k: 0.4 },
  settings: loadSettings(),
  multi: false,
  modHeld: false,
  altHeld: false,
  selAction: null,
  altLatched: false,
  altUsed: false,
  playing: true,
  panel: panelsOverlay() ? null : "monads",
  galleryOpen: false,
  anchor: null,
  anchors: [],
  toast: null,
  fitRequest: 0,
  booted: false,
  updateReady: false,

  setTool(tool) {
    set({ tool, anchor: null, anchors: [], altLatched: false, selAction: null });
  },
  setViewport(viewport) {
    set({ viewport });
  },
  setSettings(p) {
    const settings = { ...get().settings, ...p };
    set({ settings });
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* ignore */
    }
  },
  setMulti(multi) {
    set({ multi });
  },
  setModHeld(modHeld) {
    set({ modHeld });
  },
  setAltHeld(altHeld) {
    set({ altHeld });
  },
  setSelAction(selAction) {
    set({ selAction });
  },
  setAltLatched(altLatched) {
    set({ altLatched, altUsed: false });
  },
  spendAlt() {
    set({ altLatched: false, altUsed: true });
  },
  setPlaying(playing) {
    set({ playing });
  },
  setGalleryOpen(galleryOpen) {
    set({ galleryOpen });
  },
  setPanel(panel) {
    set({ panel });
  },
  setAnchor(anchor) {
    set({ anchor, anchors: anchor ? [anchor] : [] });
  },
  setAnchors(anchors, primary) {
    set({ anchors, anchor: primary !== undefined ? primary : anchors[anchors.length - 1] ?? null });
  },
  showToast(msg) {
    set({ toast: msg });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ toast: null }), 2600);
  },
  requestFit() {
    set({ fitRequest: get().fitRequest + 1 });
  },
  setBooted(booted) {
    set({ booted });
  },
  setUpdateReady(updateReady) {
    set({ updateReady });
  },
}));

/** True while multi-select is on: puck held, puck/rail latched, or Shift. */
export function isAdding(shift = false): boolean {
  const s = useUiStore.getState();
  return shift || s.multi || s.modHeld;
}

export function sameAnchor(a: AnchorRef, b: AnchorRef): boolean {
  return a.nodeId === b.nodeId && a.sub === b.sub && a.index === b.index;
}

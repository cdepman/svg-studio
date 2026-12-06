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

export interface AnchorRef {
  nodeId: string;
  sub: number;
  index: number;
}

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

export interface UiStore {
  tool: Tool;
  viewport: Viewport;
  settings: Settings;
  /** Multi-select: taps add to the selection (iPad has no shift key). */
  multi: boolean;
  playing: boolean;
  layersOpen: boolean;
  inspectorOpen: boolean;
  galleryOpen: boolean;
  anchor: AnchorRef | null;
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
  setPlaying(v: boolean): void;
  togglePanel(p: "layersOpen" | "inspectorOpen" | "galleryOpen", v?: boolean): void;
  setAnchor(a: AnchorRef | null): void;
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
  playing: true,
  layersOpen: typeof window !== "undefined" ? window.innerWidth > 1300 : true,
  inspectorOpen: true,
  galleryOpen: false,
  anchor: null,
  toast: null,
  fitRequest: 0,
  booted: false,
  updateReady: false,

  setTool(tool) {
    set({ tool, anchor: null });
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
  setPlaying(playing) {
    set({ playing });
  },
  togglePanel(p, v) {
    set({ [p]: v ?? !get()[p] } as Partial<UiStore>);
  },
  setAnchor(anchor) {
    set({ anchor });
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

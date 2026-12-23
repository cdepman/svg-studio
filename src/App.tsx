import { useEffect } from "react";
import { Canvas } from "./canvas/Canvas";
import { ContextBar, EmptyCanvas, ScopeBanner, ToolRail, TopBar } from "./ui/Chrome";
import { LayersPanel } from "./ui/LayersPanel";
import { MonadsPanel } from "./ui/MonadsPanel";
import { FileDrop } from "./ui/FileDrop";
import { PlacingGhost, usePlacing } from "./ui/placing";
import { Inspector } from "./ui/Inspector";
import { Gallery } from "./ui/Gallery";
import { useDocStore } from "./store/docStore";
import { panelsOverlay, useUiStore } from "./store/uiStore";
import { currentDocId, loadDoc, rememberCurrent, requestPersistence, saveDoc } from "./io/persist";
import { thumbnailSvg } from "./io/exportSvg";
import { finishPen, penInProgress, penUndo } from "./tools/penTool";
import { saveCurrent } from "./io/saveCurrent";
import { deleteAnchor, nudgeAnchors } from "./tools/directTool";
import { translate } from "./model/matrix";

function useBoot() {
  useEffect(() => {
    (async () => {
      // Coming back from the crash screen: the gallery is open to pick a design, so don't reopen the last one.
      if (useUiStore.getState().galleryOpen) return;
      const id = currentDocId();
      const doc = id ? await loadDoc(id).catch(() => null) : null;
      if (id && doc) useDocStore.getState().load(id, doc);
      else {
        const s = useDocStore.getState();
        await saveDoc(s.docId, s.doc, thumbnailSvg(s.doc));
        rememberCurrent(s.docId);
      }
      useUiStore.getState().requestFit();
      requestPersistence();
    })().finally(() => useUiStore.getState().setBooted(true));
  }, []);
}

/** Save shortly after edits settle, and when the app goes to the background. */
function useAutosave() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    const save = () => {
      pending = false;
      void saveCurrent();
    };
    const unsub = useDocStore.subscribe((s, prev) => {
      if (s.revision !== prev.revision) {
        clearTimeout(timer);
        pending = s.docId === prev.docId; // opening a design is not an edit
        timer = setTimeout(save, 700);
      }
    });
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        clearTimeout(timer);
        // The blank canvas behind the gallery after a crash isn't a design until something is drawn on it.
        if (!pending && !useDocStore.getState().gestureBase && !currentDocId()) return;
        pending = false;
        void saveCurrent({ commitGesture: true });
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      unsub();
      document.removeEventListener("visibilitychange", onHide);
      clearTimeout(timer);
      // The app is closing down (a crash, say): save edits still waiting now, before another design is loaded.
      if (pending) {
        useDocStore.getState().cancelGesture();
        save();
      }
    };
  }, []);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      // Typing in a text box keeps all its keys. Sliders, color wells and checkboxes only need their own.
      // Their own keys (arrows on a slider, space on a checkbox) stay theirs; Cmd shortcuts like undo still work.
      const field = t.closest("input, textarea, [contenteditable]");
      const plainControl = field instanceof HTMLInputElement && /^(color|range|checkbox|radio|button)$/.test(field.type);
      if (field && !(plainControl && (e.metaKey || e.ctrlKey))) return;
      const ds = useDocStore.getState();
      const ui = useUiStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) ds.redo();
        else if (!penUndo()) ds.undo();
      } else if (mod && k === "y") {
        e.preventDefault();
        ds.redo();
      } else if (mod && k === "d") {
        e.preventDefault();
        ds.duplicateSelection();
      } else if (mod && k === "g") {
        e.preventDefault();
        if (e.shiftKey) ds.ungroupSelection();
        else ds.group();
      } else if (mod && k === "a") {
        e.preventDefault();
        ds.select(ds.scope.kind === "doc" ? ds.doc.children.map((n) => n.id) : (ds.doc.monads.find((m) => ds.scope.kind === "monad" && m.id === ds.scope.monadId)?.children ?? []).map((n) => n.id));
      } else if (mod && k === "]") {
        e.preventDefault();
        ds.zOrder(e.shiftKey ? "front" : "forward");
      } else if (mod && k === "[") {
        e.preventDefault();
        ds.zOrder(e.shiftKey ? "back" : "backward");
      } else if (k === "backspace" || k === "delete") {
        if (ui.tool === "direct" && ui.anchors.length) deleteAnchor();
        else ds.deleteSelection();
      } else if (k === "escape") {
        if (penInProgress()) finishPen(false);
        else if (ds.scope.kind === "monad" && !ds.selection.length) {
          ds.exitMonad();
          ui.requestFit();
        } else {
          ds.select([]);
          ui.setAnchors([]);
        }
      } else if (k === "enter" && penInProgress()) finishPen(false);
      else if (!mod && k === "v") ui.setTool("select");
      else if (!mod && k === "a") ui.setTool("direct");
      else if (!mod && k === "b") ui.setTool("pencil");
      else if (!mod && k === "p") ui.setTool("pen");
      else if (!mod && k === "m") ui.setTool("shape");
      else if (!mod && k === "0") ui.requestFit();
      else if (!mod && k === " " && e.shiftKey) ui.setPlaying(!ui.playing);
      else if (!mod && ui.tool === "direct" && ui.anchors.length && ["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(k)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        nudgeAnchors(k === "arrowleft" ? -step : k === "arrowright" ? step : 0, k === "arrowup" ? -step : k === "arrowdown" ? step : 0);
      } else if (!mod && ds.selection.length && ["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(k)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = k === "arrowleft" ? -step : k === "arrowright" ? step : 0;
        const dy = k === "arrowup" ? -step : k === "arrowdown" ? step : 0;
        ds.transformSelection(translate(dx, dy), "nudge");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** Turned to portrait with both side panels open, they would cover the canvas: keep the left one. */
function useOnePanelWhenNarrow() {
  useEffect(() => {
    const fit = () => {
      const ui = useUiStore.getState();
      if (panelsOverlay() && ui.layersOpen && ui.inspectorOpen) ui.togglePanel("inspectorOpen", false);
    };
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
}

export function App() {
  useBoot();
  useAutosave();
  useShortcuts();
  useOnePanelWhenNarrow();
  const layersOpen = useUiStore((s) => s.layersOpen);
  const leftTab = useUiStore((s) => s.settings.leftTab);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const placing = usePlacing((s) => !!s.piece && s.out);
  const toast = useUiStore((s) => s.toast);
  return (
    <div className={placing ? "app placing" : "app"}>
      <TopBar />
      <div className="workspace">
        <ToolRail />
        {layersOpen && (leftTab === "monads" ? <MonadsPanel /> : <LayersPanel />)}
        <main className="stage">
          <Canvas />
          <EmptyCanvas />
          <div className="stage-top">
            <ScopeBanner />
            <ContextBar />
          </div>
        </main>
        {inspectorOpen && <Inspector />}
      </div>
      <Gallery />
      <PlacingGhost />
      <FileDrop />
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

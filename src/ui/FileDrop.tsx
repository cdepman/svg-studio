// Dropping files from Finder or the Files app: artwork on the canvas becomes a placed
// monad, artwork on the Monads panel is added without placing, a project file opens.
import { useEffect, useState } from "react";
import { useUiStore } from "../store/uiStore";
import { addDroppedMonads, isArtworkFile, openFile, placeDroppedFiles } from "./fileActions";
import { canvasRect, clientToWorld } from "./placing";

type Where = "canvas" | "panel" | "gallery";

function whereIs(e: DragEvent): Where {
  if (useUiStore.getState().galleryOpen) return "gallery";
  return (e.target as Element | null)?.closest?.(".monads-panel") ? "panel" : "canvas";
}

async function receive(files: File[], where: Where, at: { x: number; y: number }) {
  const ui = useUiStore.getState();
  const art = files.filter(isArtworkFile);
  const project = files.find((f) => /\.(rrs|json)$/i.test(f.name));
  if (where === "gallery") {
    if (project ?? art[0]) return openFile((project ?? art[0])!);
  } else if (art.length) return where === "panel" ? addDroppedMonads(art) : placeDroppedFiles(art, at);
  else if (project) return openFile(project);
  ui.showToast("Drop .svg, .ai or .rrs files here.");
}

export function FileDrop() {
  const [where, setWhere] = useState<Where | null>(null);
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
      setWhere(whereIs(e));
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setWhere(null);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // or the browser leaves the app to show the file
      setWhere(null);
      if (!useUiStore.getState().booted) return;
      const r = canvasRect();
      // Dropped on a toolbar: use the nearest spot on the canvas.
      const x = r ? Math.max(r.left, Math.min(r.right, e.clientX)) : e.clientX;
      const y = r ? Math.max(r.top, Math.min(r.bottom, e.clientY)) : e.clientY;
      void receive([...e.dataTransfer!.files], whereIs(e), clientToWorld(x, y));
    };
    window.addEventListener("dragenter", over);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", over);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);
  if (!where) return null;
  return (
    <div className="file-drop">
      <span>{where === "canvas" ? "Drop to place on the canvas" : where === "panel" ? "Drop to add to this design's monads" : "Drop to open"}</span>
    </div>
  );
}

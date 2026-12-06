// Export: the same React scene renderer, serialized to a standalone SVG file.
import { renderToStaticMarkup } from "react-dom/server";
import type { Doc } from "../model/types";
import { MonadDefs, SceneNodes, type RenderCtx } from "../render/Scene";
import { echoMotionCss, motionCss } from "../render/motionCss";

export interface ExportOptions {
  /** Include motion as CSS keyframes (plays in browsers). */
  animated: boolean;
  /** Paint the document background. */
  background: boolean;
  /** Pixel size for width/height attributes (defaults to the artboard size). */
  width?: number;
}

export function exportSvg(doc: Doc, opts: ExportOptions = { animated: true, background: true }): string {
  const ctx: RenderCtx = { idp: "", tint: null, monads: doc.monads, interactive: false, bakeEcho: opts.animated };
  const css = opts.animated ? [motionCss(doc).replace(/\.rrs-paused[^\n]*\n?/, ""), echoMotionCss(doc)].filter(Boolean).join("\n") : "";
  const w = opts.width ?? doc.width;
  const h = (w / doc.width) * doc.height;
  const body = renderToStaticMarkup(
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${doc.width} ${doc.height}`} width={w} height={h}>
      {css && <style>{css}</style>}
      <MonadDefs monads={doc.monads} interactive={false} echo={opts.animated ? "bake" : undefined} />
      {opts.background && doc.background && <rect width={doc.width} height={doc.height} fill={doc.background} />}
      <SceneNodes nodes={doc.children} ctx={ctx} />
    </svg>
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n${body}`;
}

/** Small preview for the gallery: the static drawing scaled down. */
export function thumbnailSvg(doc: Doc): string {
  // Match the canvas, which shows a transparent artboard as white.
  return exportSvg({ ...doc, background: doc.background ?? "#ffffff" }, { animated: false, background: true, width: 240 });
}

/** Rasterize to PNG at a given pixel width (static frame). */
export async function exportPng(doc: Doc, width = 3000): Promise<Blob> {
  const svg = exportSvg(doc, { animated: false, background: true, width });
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.round((width / doc.width) * doc.height);
    const g = canvas.getContext("2d")!;
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("PNG encoding failed"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

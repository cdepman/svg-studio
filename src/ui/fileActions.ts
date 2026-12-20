// File menu actions: open, place, export, and the bundled starter motifs.
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { importSvgText, type ImportResult } from "../io/importSvg";
import { importAiFile } from "../io/importAi";
import { exportPng, exportSvg, thumbnailSvg } from "../io/exportSvg";
import { parseRrs, serializeDoc } from "../io/rrsFile";
import { embedDoc, extractDoc } from "../io/studioSvg";
import { autoGroup } from "../io/autoGroup";
import { pickFiles, safeName, saveFile } from "../io/files";
import { saveDoc, rememberCurrent } from "../io/persist";
import { newDoc, newGroup } from "../model/defaults";
import { chain, scale, translate } from "../model/matrix";
import { listBounds } from "../model/bounds";
import { boxCenter } from "../model/pathGeom";
import { uid } from "../model/ids";
import type { Doc, Monad, SceneNode } from "../model/types";

function toast(m: string) {
  useUiStore.getState().showToast(m);
}

async function readText(f: File): Promise<string> {
  return await f.text();
}

const isAi = (f: File) => /\.ai$/i.test(f.name);
const baseName = (filename: string) => filename.replace(/\.[^.]+$/, "");

/** What Illustrator features the studio left out, as a short phrase for a toast. */
function leftOut(unsupported: Record<string, number>): string {
  const names = Object.keys(unsupported).map((k) => (k === "image" ? "placed photos" : k === "foreign object" ? "Illustrator-only effects" : k === "text" ? "text" : k === "blend mode" ? "blend modes" : k));
  return names.length ? ` Left out: ${[...new Set(names)].join(", ")}.` : "";
}

/** An Illustrator file as a document: its real layers and groups, with repeats still live. */
export function docFromAiBytes(bytes: Uint8Array, filename: string): Doc {
  const r = importAiFile(bytes);
  const boards = r.artboards.length > 1 ? ` First of ${r.artboards.length} artboards.` : "";
  toast(`Opened ${filename}: ${r.stats.paths} shapes${r.repeats ? `, ${r.repeats} live repeat${r.repeats === 1 ? "" : "s"}` : ""}.${boards}${leftOut(r.unsupported)}`);
  return { ...newDoc(baseName(filename)), width: Math.round(r.width), height: Math.round(r.height), background: r.background, children: r.nodes };
}

/** The shapes in an SVG or Illustrator file. */
async function readArtwork(f: File): Promise<ImportResult> {
  return isAi(f) ? importAiFile(new Uint8Array(await f.arrayBuffer())) : importSvgText(await readText(f));
}

const ARTWORK = ".svg,.ai,image/svg+xml,application/illustrator,application/postscript,application/pdf";

export async function openDocumentFile() {
  const [f] = await pickFiles(`.rrs,.json,application/json,${ARTWORK}`);
  if (!f) return;
  try {
    if (isAi(f)) return await openAsNew(docFromAiBytes(new Uint8Array(await f.arrayBuffer()), f.name));
    const text = await readText(f);
    const doc = /\.svg$/i.test(f.name) || text.trimStart().startsWith("<") ? docFromSvgText(text, f.name) : parseRrs(text);
    await openAsNew(doc);
  } catch (e) {
    toast(`Couldn't open ${f.name}: ${(e as Error).message}`);
  }
}

/** An SVG as a document: the saved design if the studio wrote it, else its shapes made editable. */
export function docFromSvgText(text: string, filename: string): Doc {
  const saved = extractDoc(text);
  if (saved) return saved.doc;
  const r = importSvgText(text);
  toast(`Opened ${filename}: ${r.stats.paths} shapes${r.stats.raw ? `, ${r.stats.raw} kept as-is (masks, images, text)` : ""}.`);
  // Converted Illustrator files arrive as one long flat list; rebuild groups from what repeats.
  return { ...newDoc(filename.replace(/\.[^.]+$/, "")), width: Math.round(r.width), height: Math.round(r.height), background: r.background, children: autoGroup(r.nodes) };
}

export async function openAsNew(doc: Doc) {
  const id = uid("d");
  await saveDoc(id, doc, thumbnailSvg(doc));
  useDocStore.getState().load(id, doc);
  rememberCurrent(id);
  useUiStore.getState().requestFit();
  useUiStore.getState().togglePanel("galleryOpen", false);
}

/** Place an SVG file's artwork into the current document as one group, fitted to the artboard. */
export async function placeSvgFile() {
  const files = await pickFiles(ARTWORK, true);
  for (const f of files) {
    try {
      const r = await readArtwork(f);
      if (!r.nodes.length) continue;
      placeNodes(r.nodes, baseName(f.name));
    } catch (e) {
      toast(`Couldn't read ${f.name}: ${(e as Error).message}`);
    }
  }
}

export function placeNodes(nodes: SceneNode[], name: string, fraction = 0.5) {
  const ds = useDocStore.getState();
  const b = listBounds(ds.doc, nodes);
  const g = newGroup(nodes, name);
  if (b) {
    const target = Math.min(ds.doc.width, ds.doc.height) * fraction;
    const s = Math.min(1, target / Math.max(b.w, b.h));
    const c = boxCenter(b);
    g.transform = chain(translate(-c.x, -c.y), scale(s), translate(ds.doc.width / 2, ds.doc.height / 2));
  }
  ds.addNodes([nodes.length === 1 ? { ...nodes[0], transform: chain(nodes[0].transform, g.transform) } : g]);
}

/** Each top-level piece of an SVG becomes its own monad (good for motif sheets). */
export function addMonadsFromNodes(nodes: SceneNode[], baseName: string): number {
  const ds = useDocStore.getState();
  const made: Monad[] = [];
  const pieces = nodes.length === 1 && nodes[0].type === "group" && nodes[0].children.length > 1 ? nodes[0].children.map((c) => ({ ...c, transform: chain(c.transform, nodes[0].transform) })) : nodes;
  pieces.forEach((n, i) => {
    const b = listBounds(ds.doc, [n]);
    const c = b ? boxCenter(b) : { x: 0, y: 0 };
    made.push({ id: uid("mo"), name: pieces.length > 1 ? `${baseName} ${i + 1}` : baseName, createdAt: Date.now(), children: [{ ...n, transform: chain(n.transform, translate(-c.x, -c.y)) }] });
  });
  ds.commit((d) => ({ ...d, monads: [...d.monads, ...made] }));
  return made.length;
}

export async function monadsFromSvgFile() {
  const files = await pickFiles(ARTWORK, true);
  let total = 0;
  for (const f of files) {
    try {
      const r = await readArtwork(f);
      total += addMonadsFromNodes(r.nodes, f.name.replace(/\.[^.]+$/, ""));
    } catch (e) {
      toast(`Couldn't read ${f.name}: ${(e as Error).message}`);
    }
  }
  if (total) toast(`Added ${total} monad${total === 1 ? "" : "s"} to the library.`);
}

export async function exportSvgFile(animated: boolean) {
  const doc = useDocStore.getState().doc;
  // Every SVG we write carries the editable document, so it reopens here as a design, not flat shapes.
  const svg = embedDoc(exportSvg(doc, { animated, background: true }), doc);
  const blob = new Blob([svg], { type: "image/svg+xml" });
  await saveFile(blob, `${safeName(doc.name)}${animated ? "-animated" : ""}.svg`);
}

export async function exportPngFile() {
  const doc = useDocStore.getState().doc;
  try {
    toast("Rendering PNG…");
    const blob = await exportPng(doc, Math.min(6000, Math.max(2000, doc.width * 2)));
    await saveFile(blob, `${safeName(doc.name)}.png`);
  } catch (e) {
    toast(`PNG export failed: ${(e as Error).message}`);
  }
}

export async function exportRrsFile() {
  const doc = useDocStore.getState().doc;
  await saveFile(new Blob([serializeDoc(doc)], { type: "application/json" }), `${safeName(doc.name)}.rrs`);
}

// --- Starter motifs bundled with the app (your v1 seed library) -------------

const starters = import.meta.glob("/motif-seed-library/svg/*.svg", { query: "?raw", import: "default" });

export function starterNames(): string[] {
  return Object.keys(starters)
    .map((p) => p.split("/").pop()!.replace(/\.svg$/, ""))
    .sort();
}

export async function addStarterMonad(name: string) {
  const key = Object.keys(starters).find((p) => p.endsWith(`/${name}.svg`));
  if (!key) return;
  const text = (await starters[key]()) as string;
  const r = importSvgText(text);
  const n = addMonadsFromNodes([newGroup(r.nodes, name)], name);
  toast(`Added "${name}" to your monads.`);
  return n;
}

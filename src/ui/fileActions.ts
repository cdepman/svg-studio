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
import { newDoc, newGroup, newInstance, newModifier } from "../model/defaults";
import { chain, scale, translate } from "../model/matrix";
import { listBounds } from "../model/bounds";
import { moveNodeBy } from "../model/modifiers";
import { boxCenter } from "../model/pathGeom";
import { uid } from "../model/ids";
import type { Doc, Monad, Pt, SceneNode } from "../model/types";
import { monadsToAdd, parseLibraryItemSvg, type LibraryItem } from "../io/library";
import { finishPen, penInProgress } from "../tools/penTool";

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
  if (f) await openFile(f);
}

export async function openFile(f: File) {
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
  useUiStore.getState().setGalleryOpen(false);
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
  const pieces = nodes.length === 1 && nodes[0].type === "group" && nodes[0].children.length > 1 ? nodes[0].children.map((c) => moveNodeBy(c, nodes[0].transform)) : nodes;
  pieces.forEach((n, i) => {
    const b = listBounds(ds.doc, [n]);
    const c = b ? boxCenter(b) : { x: 0, y: 0 };
    made.push({ id: uid("mo"), name: pieces.length > 1 ? `${baseName} ${i + 1}` : baseName, createdAt: Date.now(), children: [moveNodeBy(n, translate(-c.x, -c.y))] });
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
  if (total) toast(`Added ${total} monad${total === 1 ? "" : "s"}. Drag from the Monads panel to place.`);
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
    const blob = await exportPng(doc);
    await saveFile(blob, `${safeName(doc.name)}.png`);
  } catch (e) {
    toast(`PNG export failed: ${(e as Error).message}`);
  }
}

export async function exportRrsFile() {
  const doc = useDocStore.getState().doc;
  await saveFile(new Blob([serializeDoc(doc)], { type: "application/json" }), `${safeName(doc.name)}.rrs`);
}

/** An artwork file as one reusable monad, centered. A design saved by the studio keeps its own monads and live repeats. */
export async function itemFromFile(f: File): Promise<LibraryItem> {
  const name = baseName(f.name);
  let nodes: SceneNode[];
  let deps: Monad[] = [];
  if (isAi(f)) nodes = (await readArtwork(f)).nodes;
  else {
    const text = await readText(f);
    const lib = parseLibraryItemSvg(text);
    if (lib) return lib;
    const saved = extractDoc(text);
    if (saved) {
      nodes = saved.doc.children;
      deps = saved.doc.monads;
    } else nodes = autoGroup(importSvgText(text).nodes);
  }
  if (!nodes.length) throw new Error("no shapes in it");
  return itemFromNodes(nodes, name, deps);
}

function itemFromNodes(nodes: SceneNode[], name: string, deps: Monad[] = []): LibraryItem {
  const b = listBounds({ ...newDoc(), monads: deps }, nodes);
  const c = b ? boxCenter(b) : { x: 0, y: 0 };
  const now = Date.now();
  // Moved as a group: repeats inside keep their centers, which live in the same space as the shapes.
  const children = [newGroup(nodes, name, translate(-c.x, -c.y))];
  return { id: uid("lib"), name, tags: [], source: null, createdAt: now, updatedAt: now, deps, monad: { id: uid("mo"), name, createdAt: now, children } };
}

const DROP_STEP = 60;
export const isArtworkFile = (f: File) => /\.(svg|ai)$/i.test(f.name) || f.type === "image/svg+xml";

/** Files dropped on the canvas: each becomes a monad, placed where it was dropped. */
export async function placeDroppedFiles(files: File[], at: Pt) {
  let placed = 0;
  for (const f of files) {
    try {
      const item = await itemFromFile(f);
      const off = (placed * DROP_STEP) / useUiStore.getState().viewport.k;
      if (placeItem(item, { x: at.x + off, y: at.y + off })) placed++;
    } catch (e) {
      toast(`Couldn't read ${f.name}: ${(e as Error).message}`);
    }
  }
}

/** Files dropped on the Monads panel: added to this design, not placed. */
export async function addDroppedMonads(files: File[]) {
  let n = 0;
  for (const f of files) {
    try {
      const item = await itemFromFile(f);
      useDocStore.getState().commit((d) => ({ ...d, monads: [...d.monads, ...monadsToAdd(d, item)] }));
      n++;
    } catch (e) {
      toast(`Couldn't read ${f.name}: ${(e as Error).message}`);
    }
  }
  if (n) toast(`Added ${n} monad${n === 1 ? "" : "s"}. Drag onto the canvas to place.`);
}

/** Place a library item or starter motif with its middle at a canvas point, and select it. */
export function placeItem(item: LibraryItem, at: Pt): boolean {
  const { doc } = useDocStore.getState();
  // A starter already used in this design is the same monad, not a second copy of it.
  const known = item.monad.starter ? doc.monads.find((m) => m.starter === item.monad.starter) : undefined;
  return placeMonadAt(known?.id ?? item.monad.id, at, known ? [] : monadsToAdd(doc, item));
}

export function placeMonadAt(monadId: string, at: Pt, add: Monad[] = []): boolean {
  const ui = useUiStore.getState();
  if (penInProgress()) finishPen(false);
  if (!useDocStore.getState().placeMonad(monadId, at, add)) {
    toast("A monad can't be placed inside itself.");
    return false;
  }
  if (ui.tool !== "select") ui.setTool("select");
  return true;
}

// --- Starter motifs bundled with the app (your v1 seed library) -------------

const starters = import.meta.glob("/motif-seed-library/svg/*.svg", { query: "?raw", import: "default" });
const starterItems = new Map<string, Promise<LibraryItem | null>>();
const STARTER_SIZE = 600;

export function starterNames(): string[] {
  return Object.keys(starters)
    .map((p) => p.split("/").pop()!.replace(/\.svg$/, ""))
    .sort();
}

/** "flowers-grouped-05" reads better as "Flower 5". */
export function starterLabel(name: string): string {
  const flower = /^flowers-grouped-0*(\d+)$/.exec(name);
  if (flower) return `Flower ${flower[1]}`;
  const words = name.replace(/-/g, " ");
  return words[0].toUpperCase() + words.slice(1);
}

/** A starter motif as a library item, at an even size. Read once, when its tile first shows. */
export function starterItem(name: string): Promise<LibraryItem | null> {
  let p = starterItems.get(name);
  if (!p) {
    p = (async () => {
      const key = Object.keys(starters).find((k) => k.endsWith(`/${name}.svg`));
      if (!key) return null;
      const r = importSvgText((await starters[key]()) as string);
      const b = listBounds(newDoc(), r.nodes);
      if (!b) return null;
      const s = STARTER_SIZE / Math.max(b.w, b.h, 1);
      const item = itemFromNodes([newGroup(r.nodes, starterLabel(name), scale(s))], starterLabel(name));
      return { ...item, id: `starter:${name}`, monad: { ...item.monad, starter: name } };
    })().catch(() => {
      starterItems.delete(name); // offline, say: try again next time
      return null;
    });
    starterItems.set(name, p);
  }
  return p;
}

// --- Ready-made rings, to begin a design from -------------------------------

/** Starter motifs that make a good ring as they are. */
export const RING_STARTERS = ["jelly", "claw", "flowers-grouped-15", "mane", "flowers-grouped-26", "mantis-ball"];

/** The motif as petals around the middle of the artboard: one live monad with a radial repeat. */
export function ringOf(item: LibraryItem, doc: Pick<Doc, "width" | "height">, monadId = item.monad.id): SceneNode {
  const box = listBounds({ ...newDoc(), monads: [item.monad, ...item.deps] }, item.monad.children) ?? { x: -50, y: -50, w: 100, h: 100 };
  const board = Math.min(doc.width, doc.height);
  const center = { x: doc.width / 2, y: doc.height / 2 };
  const n = newInstance(monadId, item.name, chain(translate(-box.x - box.w / 2, -box.y - box.h), scale((board * 0.42) / Math.max(box.w, box.h)), translate(center.x, center.y - board * 0.02)));
  const radial = newModifier("radial", { center, w: box.w, h: box.h });
  return { ...n, modifiers: [{ ...radial, center } as typeof radial] };
}

export function ringDoc(item: LibraryItem, name = item.name): Doc {
  const doc = newDoc(name);
  return { ...doc, monads: [item.monad, ...item.deps], children: [ringOf(item, doc)] };
}

/** Put the ring in the open design as one undo step, selected and ready to adjust. */
export function addRing(item: LibraryItem) {
  const ds = useDocStore.getState();
  const known = ds.doc.monads.find((m) => m.starter && m.starter === item.monad.starter);
  const node = ringOf(item, ds.doc, known?.id);
  ds.commit((d) => ({ ...d, monads: known ? d.monads : [...d.monads, ...monadsToAdd(d, item)], children: [...d.children, node] }));
  ds.select([node.id]);
}

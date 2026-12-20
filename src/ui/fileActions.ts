// File menu actions: open, place, export, and the bundled starter motifs.
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { importSvgText } from "../io/importSvg";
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

function aiHelp() {
  toast("Illustrator files need converting first: run `npm run convert:archive` on your Mac, then open the SVGs.");
}

export async function openDocumentFile() {
  const [f] = await pickFiles(".rrs,.svg,.json,image/svg+xml,application/json");
  if (!f) return;
  if (/\.ai$/i.test(f.name)) return aiHelp();
  try {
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
  const files = await pickFiles(".svg,image/svg+xml", true);
  for (const f of files) {
    if (/\.ai$/i.test(f.name)) {
      aiHelp();
      continue;
    }
    try {
      const r = importSvgText(await readText(f));
      if (!r.nodes.length) continue;
      placeNodes(r.nodes, f.name.replace(/\.[^.]+$/, ""));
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
  const files = await pickFiles(".svg,image/svg+xml", true);
  let total = 0;
  for (const f of files) {
    try {
      const r = importSvgText(await readText(f));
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

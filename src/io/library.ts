// The monad library: monads saved outside any one document, so they can be
// reused, mixed and remixed across designs. Each item is a monad plus every
// monad it places inside itself (deps), so it is self-contained.
//
// Placing an item copies it into the open document. Later edits to the copy
// stay in that document; the library item doesn't change, and vice versa.
import type { Doc, Monad, SceneNode } from "../model/types";
import { listBounds } from "../model/bounds";
import { boxCenter } from "../model/pathGeom";
import { findMonad, findNode, inPaintOrder, referencedMonads, parentMatrix, topLevelIds } from "../model/tree";
import { translate } from "../model/matrix";
import { moveNodeBy } from "../model/modifiers";
import { newDoc, newInstance } from "../model/defaults";
import { uid } from "../model/ids";
import { exportSvg } from "./exportSvg";
import { embedJson, extractJson } from "./studioSvg";
import { resanitize } from "./rrsFile";

export interface LibraryItem {
  id: string;
  name: string;
  tags: string[];
  /** Name of the design it was harvested from. */
  source: string | null;
  createdAt: number;
  updatedAt: number;
  monad: Monad;
  deps: Monad[];
}

/** A one-monad document that shows the item, centered, with a little margin. */
export function itemDoc(item: Pick<LibraryItem, "name" | "monad" | "deps">): Doc {
  const monads = [item.monad, ...item.deps];
  const box = listBounds({ ...newDoc(), monads }, item.monad.children) ?? { x: -50, y: -50, w: 100, h: 100 };
  const pad = Math.max(box.w, box.h) * 0.06;
  const doc = newDoc(item.name);
  doc.width = Math.max(1, Math.round(box.w + pad * 2));
  doc.height = Math.max(1, Math.round(box.h + pad * 2));
  doc.background = null;
  doc.monads = monads;
  doc.children = [newInstance(item.monad.id, item.name, translate(pad - box.x, pad - box.y))];
  return doc;
}

export function itemThumbnail(item: Pick<LibraryItem, "name" | "monad" | "deps">): string {
  return exportSvg(itemDoc(item), { animated: false, background: false, width: 160 });
}

function depsOf(doc: Doc, nodes: SceneNode[]): Monad[] {
  return [...referencedMonads(doc, nodes)].map((id) => findMonad(doc, id)).filter(Boolean) as Monad[];
}

/** A document monad, as a new library item. */
export function itemFromMonad(doc: Doc, monad: Monad): LibraryItem {
  const now = Date.now();
  return { id: uid("lib"), name: monad.name, tags: [], source: doc.name, createdAt: now, updatedAt: now, monad, deps: depsOf(doc, monad.children) };
}

/**
 * Selected shapes, as a new library item, without changing the document.
 * `nodes` is the tree the selection lives in (the canvas or an open monad).
 */
export function itemFromSelection(doc: Doc, nodes: SceneNode[], selection: string[], name?: string): LibraryItem | null {
  const ids = inPaintOrder(nodes, topLevelIds(nodes, selection));
  if (!ids.length) return null;
  const items = ids.map((id) => findNode(nodes, id)!).filter(Boolean);
  const world = items.map((n) => moveNodeBy(n, parentMatrix(nodes, n.id)));
  const b = listBounds(doc, world);
  const c = b ? boxCenter(b) : { x: 0, y: 0 };
  const children = world.map((n) => moveNodeBy(n, translate(-c.x, -c.y)));
  // Imported files name things "Layer_1-2" or "Group 7"; a name from the source reads better.
  const own = items.length === 1 ? items[0].name : "";
  const generic = !own || /^(layer|group|shape|path|monad|clip[- ]?group)?[\s_\-\d]*$/i.test(own);
  const monad: Monad = { id: uid("mo"), name: name ?? (generic ? `${doc.name} piece` : own), createdAt: Date.now(), children };
  const now = Date.now();
  return { id: uid("lib"), name: monad.name, tags: [], source: doc.name, createdAt: now, updatedAt: now, monad, deps: depsOf(doc, children) };
}

/**
 * The monads to add to a document so it can place this item. Monads the
 * document already has (placed from the library before) are reused, not doubled.
 */
export function monadsToAdd(doc: Doc, item: LibraryItem): Monad[] {
  const have = new Set(doc.monads.map((m) => m.id));
  return [item.monad, ...item.deps].filter((m) => !have.has(m.id));
}

// --- As a file: an SVG of the monad, with the item tucked inside -----------

export function libraryItemSvg(item: LibraryItem): string {
  return embedJson(exportSvg(itemDoc(item), { animated: false, background: false }), "monad", JSON.stringify({ kind: "radial-repeat-studio-monad", schemaVersion: 1, item }), item.id);
}

export function parseLibraryItemSvg(text: string): LibraryItem | null {
  const raw = extractJson(text, "monad");
  if (!raw) return null;
  const parsed = JSON.parse(raw.json);
  if (parsed?.kind !== "radial-repeat-studio-monad" || !parsed.item?.monad) return null;
  // Same safety rule as documents: imported raw markup is re-sanitized on load.
  const item = parsed.item as LibraryItem;
  const [monad, ...deps] = resanitize({ ...newDoc(), monads: [item.monad, ...(item.deps ?? [])] }).monads;
  return { ...item, monad, deps, tags: Array.isArray(item.tags) ? item.tags.map(String) : [] };
}

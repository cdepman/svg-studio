// The document store: the current document, what is selected, which scope is
// being edited (main canvas or a monad), and undo history.
//
// Continuous gestures (dragging, slider scrubbing) call beginGesture once, then
// `preview` on every frame, then endGesture: the whole gesture is one undo step
// and history is never written per frame.
import { create } from "zustand";
import type { Doc, EditScope, Mat, Modifier, ModifierKind, Monad, Motion, PathNode, SceneNode, Subpath } from "../model/types";
import { newDoc, newGroup, newInstance, newModifier, newPath, defaultMotion } from "../model/defaults";
import {
  cloneNode,
  findMonad,
  findNode,
  groupNodes,
  inPaintOrder,
  insertNodes,
  locate,
  moveNode,
  moveZ,
  parentMatrix,
  referencedMonads,
  removeNodes,
  scopeChildren,
  topLevelIds,
  ungroup,
  updateNode,
  walk,
  withScopeChildren,
  worldMatrix,
  type ZMove,
} from "../model/tree";
import { moveNodeBy } from "../model/modifiers";
import { baseBounds, listBounds, placeScale } from "../model/bounds";
import { chain, invert, multiply, scale, translate } from "../model/matrix";
import { boxCenter, transformPaths } from "../model/pathGeom";
import { booleanOp, type BooleanOp } from "../geometry/paperOps";
import { uid } from "../model/ids";
import { transformNodes } from "./sceneOps";

const HISTORY_CAP = 150;
/** Repeats of the same named change closer together than this count as one undo step. */
const RUN_GAP_MS = 900;
let lastRun: string | null = null;
let lastRunAt = 0;
/** The document the last named change produced; anything else touching the doc ends the run. */
let lastRunDoc: Doc | null = null;

export interface DocStore {
  docId: string;
  doc: Doc;
  scope: EditScope;
  selection: string[];
  past: Doc[];
  future: Doc[];
  gestureBase: Doc | null;
  /** Bumped whenever the document changes; the autosaver watches it. */
  revision: number;

  // --- lifecycle
  load(docId: string, doc: Doc): void;
  newDocument(): void;

  // --- core mutation
  /**
   * Apply a change as one undo step. With a `run` name, quick repeats of the same kind of change
   * (holding an arrow key, typing a name) join the step before them instead of each adding one.
   */
  commit(fn: (doc: Doc) => Doc, run?: string): void;
  beginGesture(): void;
  /** Make the step just committed part of the gesture now starting, so both undo together. */
  foldLastIntoGesture(): void;
  preview(fn: (doc: Doc) => Doc): void;
  endGesture(): void;
  cancelGesture(): void;
  /** During a gesture: recompute from the gesture's base doc. Otherwise: commit. */
  live(fn: (base: Doc) => Doc): void;
  undo(): void;
  redo(): void;

  // --- selection / scope
  select(ids: string[]): void;
  toggleSelect(id: string): void;
  enterMonad(monadId: string): void;
  exitMonad(): void;

  // --- node edits (all act on the current scope)
  updateNode(id: string, fn: (n: SceneNode) => SceneNode, run?: string): void;
  updateSelected(fn: (n: SceneNode) => SceneNode): void;
  addNodes(nodes: SceneNode[], opts?: { parentId?: string | null; index?: number | null; select?: boolean }): void;
  deleteSelection(): void;
  duplicateSelection(offset?: number): void;
  group(): void;
  ungroupSelection(): void;
  zOrder(dir: ZMove): void;
  move(id: string, parentId: string | null, index: number): void;
  transformSelection(m: Mat, run?: string): void;

  addModifier(id: string, kind: ModifierKind): void;
  updateModifier(id: string, modId: string, patch: Partial<Modifier>): void;
  removeModifier(id: string, modId: string): void;
  moveModifier(id: string, modId: string, dir: -1 | 1): void;
  setMotion(id: string, patch: Partial<Motion>): void;

  boolean(op: BooleanOp): void;
  makeCompound(): void;
  releaseCompound(): void;
  makeMonad(): void;
  detachInstance(): void;
  /**
   * Put a monad on the canvas with its middle at `at`, adding `monads` to the document first if
   * they are missing. One undo step. False when it can't go here (a monad inside itself).
   */
  placeMonad(monadId: string, at: { x: number; y: number }, monads?: Monad[]): boolean;
  deleteMonad(monadId: string): void;
  renameMonad(monadId: string, name: string): void;
}

function children(s: { doc: Doc; scope: EditScope }) {
  return scopeChildren(s.doc, s.scope);
}

export const useDocStore = create<DocStore>((set, get) => {
  /** Apply a scope-children edit as one undoable commit. */
  const edit = (fn: (nodes: SceneNode[], doc: Doc) => SceneNode[], selection?: string[], run?: string) => {
    const s = get();
    const before = children(s);
    const after = fn(before, s.doc);
    if (after === before && !selection) return;
    get().commit((d) => withScopeChildren(d, s.scope, after), run);
    if (selection) set({ selection });
  };

  return {
    docId: uid("d"),
    doc: newDoc(),
    scope: { kind: "doc" },
    selection: [],
    past: [],
    future: [],
    gestureBase: null,
    revision: 0,

    load(docId, doc) {
      lastRun = lastRunDoc = null; // don't keep the last design in memory
      set({ docId, doc, scope: { kind: "doc" }, selection: [], past: [], future: [], gestureBase: null, revision: get().revision + 1 });
    },
    newDocument() {
      get().load(uid("d"), newDoc());
    },

    commit(fn, run) {
      const s = get();
      const next = fn(s.doc);
      if (next === s.doc) return;
      const now = Date.now();
      // Same kind of change again, straight after the last one: extend that step.
      const joins = !!run && run === lastRun && s.doc === lastRunDoc && now - lastRunAt < RUN_GAP_MS && s.past.length > 0;
      lastRun = run ?? null;
      lastRunAt = now;
      lastRunDoc = next;
      if (joins) set({ doc: next, future: [], revision: s.revision + 1 });
      else set({ doc: next, past: [...s.past, s.doc].slice(-HISTORY_CAP), future: [], revision: s.revision + 1 });
    },
    beginGesture() {
      set({ gestureBase: get().doc });
    },
    foldLastIntoGesture() {
      const s = get();
      if (!s.gestureBase || !s.past.length) return;
      set({ gestureBase: s.past[s.past.length - 1], past: s.past.slice(0, -1) });
    },
    preview(fn) {
      const s = get();
      const next = fn(s.doc);
      if (next !== s.doc) set({ doc: next });
    },
    endGesture() {
      const s = get();
      if (!s.gestureBase) return;
      if (s.gestureBase !== s.doc) {
        set({ past: [...s.past, s.gestureBase].slice(-HISTORY_CAP), future: [], gestureBase: null, revision: s.revision + 1 });
      } else set({ gestureBase: null });
    },
    cancelGesture() {
      const s = get();
      if (s.gestureBase) set({ doc: s.gestureBase, gestureBase: null });
    },
    live(fn) {
      const s = get();
      if (s.gestureBase) {
        const next = fn(s.gestureBase);
        set({ doc: next });
      } else get().commit(fn);
    },
    undo() {
      // A step still in progress (a color picker left open, say) is finished first, so it can be undone.
      if (get().gestureBase) get().endGesture();
      const s = get();
      if (!s.past.length) return;
      const prev = s.past[s.past.length - 1];
      set({ doc: prev, past: s.past.slice(0, -1), future: [s.doc, ...s.future], revision: s.revision + 1, selection: s.selection.filter((id) => findNode(scopeChildren(prev, s.scope), id)) });
    },
    redo() {
      const s = get();
      if (!s.future.length) return;
      const next = s.future[0];
      set({ doc: next, past: [...s.past, s.doc], future: s.future.slice(1), revision: s.revision + 1, selection: s.selection.filter((id) => findNode(scopeChildren(next, s.scope), id)) });
    },

    select(ids) {
      set({ selection: ids });
    },
    toggleSelect(id) {
      const sel = get().selection;
      set({ selection: sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id] });
    },
    enterMonad(monadId) {
      if (findMonad(get().doc, monadId)) set({ scope: { kind: "monad", monadId }, selection: [] });
    },
    exitMonad() {
      set({ scope: { kind: "doc" }, selection: [] });
    },

    updateNode(id, fn, run) {
      edit((nodes) => updateNode(nodes, id, fn), undefined, run);
    },
    updateSelected(fn) {
      const ids = get().selection;
      edit((nodes) => ids.reduce((acc, id) => updateNode(acc, id, fn), nodes));
    },
    addNodes(items, opts = {}) {
      edit((nodes) => insertNodes(nodes, opts.parentId ?? null, opts.index ?? null, items), opts.select === false ? undefined : items.map((n) => n.id));
    },
    deleteSelection() {
      const ids = new Set(get().selection);
      if (!ids.size) return;
      edit((nodes) => removeNodes(nodes, ids), []);
    },
    duplicateSelection(offset = 24) {
      const s = get();
      const nodes = children(s);
      const top = inPaintOrder(nodes, topLevelIds(nodes, s.selection));
      if (!top.length) return;
      let next = nodes;
      const newIds: string[] = [];
      for (const id of top) {
        const loc = locate(next, id)!;
        const copy = cloneNode(findNode(next, id)!);
        copy.transform = multiply(translate(offset, offset), copy.transform);
        newIds.push(copy.id);
        next = insertNodes(next, loc.parentId, loc.index + 1, [copy]);
      }
      edit(() => next, newIds);
    },
    group() {
      const s = get();
      if (!s.selection.length) return;
      const res = groupNodes(children(s), s.selection);
      if (res.groupId) edit(() => res.nodes, [res.groupId]);
    },
    ungroupSelection() {
      const s = get();
      let next = children(s);
      const sel: string[] = [];
      for (const id of s.selection) {
        const n = findNode(next, id);
        if (n?.type === "group") {
          const r = ungroup(next, id);
          next = r.nodes;
          sel.push(...r.childIds);
        } else sel.push(id);
      }
      edit(() => next, sel);
    },
    zOrder(dir) {
      const ids = get().selection;
      edit((nodes) => moveZ(nodes, ids, dir));
    },
    move(id, parentId, index) {
      edit((nodes) => moveNode(nodes, id, parentId, index));
    },
    transformSelection(m, run) {
      const s = get();
      get().commit((d) => transformNodes(d, s.scope, s.selection, m), run);
    },

    addModifier(id, kind) {
      const s = get();
      const n = findNode(children(s), id);
      if (!n) return;
      const b = baseBounds(s.doc, n) ?? { x: 0, y: 0, w: 100, h: 100 };
      const mod = newModifier(kind, { center: boxCenter(b), w: b.w, h: b.h });
      edit((nodes) => updateNode(nodes, id, (x) => ({ ...x, modifiers: [...x.modifiers, mod] })));
    },
    updateModifier(id, modId, patch) {
      edit((nodes) =>
        updateNode(nodes, id, (x) => ({ ...x, modifiers: x.modifiers.map((m) => (m.id === modId ? ({ ...m, ...patch } as Modifier) : m)) }))
      );
    },
    removeModifier(id, modId) {
      edit((nodes) => updateNode(nodes, id, (x) => ({ ...x, modifiers: x.modifiers.filter((m) => m.id !== modId) })));
    },
    moveModifier(id, modId, dir) {
      edit((nodes) =>
        updateNode(nodes, id, (x) => {
          const i = x.modifiers.findIndex((m) => m.id === modId);
          const j = i + dir;
          if (i < 0 || j < 0 || j >= x.modifiers.length) return x;
          const mods = [...x.modifiers];
          [mods[i], mods[j]] = [mods[j], mods[i]];
          return { ...x, modifiers: mods };
        })
      );
    },
    setMotion(id, patch) {
      edit((nodes) => updateNode(nodes, id, (x) => ({ ...x, motion: { ...(x.motion ?? defaultMotion()), ...patch } })));
    },

    boolean(op) {
      const s = get();
      const nodes = children(s);
      // Collect every path under the selection, in paint order, in scope space.
      const ids = inPaintOrder(nodes, topLevelIds(nodes, s.selection));
      const paths: { node: PathNode; m: Mat }[] = [];
      for (const id of ids) {
        const n = findNode(nodes, id)!;
        const visit = (x: SceneNode) => {
          if (x.type === "path") paths.push({ node: x, m: worldMatrix(nodes, x.id) });
          else if (x.type === "group") x.children.forEach(visit);
        };
        visit(n);
      }
      if (paths.length < 2) return;
      const results = booleanOp(
        op,
        paths.map((p) => ({ paths: p.node.paths, fillRule: p.node.style.fillRule, m: p.m }))
      );
      // Illustrator: minus-front keeps the back style; the others take the top style.
      const styleFrom = op === "subtract" || op === "divide" ? paths[0].node : paths[paths.length - 1].node;
      const anchorId = ids[ids.length - 1];
      const loc = locate(nodes, anchorId)!;
      const toParent = invert(parentMatrix(nodes, anchorId));
      const made = results
        .filter((r) => r.length)
        .map((r, i) => {
          const n = newPath(transformPaths(toParent, r), { ...styleFrom.style }, op === "divide" ? `Piece ${i + 1}` : styleFrom.name);
          n.style.fillRule = "nonzero";
          return n;
        });
      let next = removeNodes(nodes, new Set(ids));
      const removedBefore = loc.siblings.slice(0, loc.index).filter((x) => ids.includes(x.id)).length;
      next = insertNodes(next, loc.parentId, loc.index - removedBefore, made);
      edit(() => next, made.map((m) => m.id));
    },
    makeCompound() {
      const s = get();
      const nodes = children(s);
      const ids = inPaintOrder(nodes, topLevelIds(nodes, s.selection)).filter((id) => findNode(nodes, id)?.type === "path");
      if (ids.length < 2) return;
      const top = findNode(nodes, ids[ids.length - 1]) as PathNode;
      const toTop = invert(worldMatrix(nodes, top.id));
      const subpaths: Subpath[] = ids.flatMap((id) => {
        const n = findNode(nodes, id) as PathNode;
        return transformPaths(multiply(toTop, worldMatrix(nodes, id)), n.paths);
      });
      const compound: PathNode = { ...top, id: uid(), name: "Compound", paths: subpaths, style: { ...top.style, fillRule: "evenodd" } };
      let next = removeNodes(nodes, new Set(ids.filter((id) => id !== top.id)));
      next = updateNode(next, top.id, () => compound);
      edit(() => next, [compound.id]);
    },
    releaseCompound() {
      const s = get();
      const nodes = children(s);
      let next = nodes;
      const sel: string[] = [];
      for (const id of s.selection) {
        const n = findNode(next, id);
        if (n?.type !== "path" || n.paths.length < 2) continue;
        const loc = locate(next, id)!;
        const parts = n.paths.map((sp, i) => ({ ...n, id: uid(), name: `${n.name} ${i + 1}`, paths: [sp], style: { ...n.style, fillRule: "nonzero" as const } }));
        next = insertNodes(removeNodes(next, new Set([id])), loc.parentId, loc.index, parts);
        sel.push(...parts.map((p) => p.id));
      }
      if (sel.length) edit(() => next, sel);
    },
    makeMonad() {
      const s = get();
      const nodes = children(s);
      const ids = inPaintOrder(nodes, topLevelIds(nodes, s.selection));
      if (!ids.length) return;
      const items = ids.map((id) => findNode(nodes, id)!);
      const world = items.map((n) => moveNodeBy(n, parentMatrix(nodes, n.id)));
      const b = listBounds(s.doc, world);
      const c = b ? boxCenter(b) : { x: 0, y: 0 };
      const monad: Monad = {
        id: uid("mo"),
        name: items.length === 1 ? items[0].name : "Monad",
        createdAt: Date.now(),
        children: world.map((n) => moveNodeBy(n, translate(-c.x, -c.y))),
      };
      const anchorId = ids[ids.length - 1];
      const loc = locate(nodes, anchorId)!;
      const inst = newInstance(monad.id, monad.name, multiply(invert(parentMatrix(nodes, anchorId)), translate(c.x, c.y)));
      const removedBefore = loc.siblings.slice(0, loc.index).filter((x) => ids.includes(x.id)).length;
      const next = insertNodes(removeNodes(nodes, new Set(ids)), loc.parentId, loc.index - removedBefore, [inst]);
      set({ doc: { ...s.doc, monads: [...s.doc.monads, monad] } });
      // One undo step: rewrite the history entry so undo restores the pre-monad doc.
      const withMonad = withScopeChildren(get().doc, s.scope, next);
      set({ doc: withMonad, past: [...s.past, s.doc].slice(-HISTORY_CAP), future: [], selection: [inst.id], revision: s.revision + 1 });
    },
    detachInstance() {
      const s = get();
      const nodes = children(s);
      let next = nodes;
      const sel: string[] = [];
      for (const id of s.selection) {
        const n = findNode(next, id);
        if (n?.type !== "instance") continue;
        const m = findMonad(s.doc, n.monadId);
        if (!m) continue;
        const g = { ...newGroup(m.children.map(cloneNode), n.name, n.transform), modifiers: n.modifiers, motion: n.motion, opacity: n.opacity };
        next = updateNode(next, id, () => g);
        sel.push(g.id);
      }
      if (sel.length) edit(() => next, sel);
    },
    placeMonad(monadId, at, monads = []) {
      const s = get();
      const have = new Set(s.doc.monads.map((m) => m.id));
      const add = monads.filter((m) => !have.has(m.id));
      const doc = add.length ? { ...s.doc, monads: [...s.doc.monads, ...add] } : s.doc;
      const m = findMonad(doc, monadId);
      if (!m) return false;
      if (s.scope.kind === "monad" && (s.scope.monadId === monadId || referencedMonads(doc, m.children).has(s.scope.monadId))) return false;
      const box = listBounds(doc, m.children);
      const c = box ? boxCenter(box) : { x: 0, y: 0 };
      const inst = newInstance(monadId, m.name, chain(translate(-c.x, -c.y), scale(placeScale(box, doc)), translate(at.x, at.y)));
      get().commit(() => withScopeChildren(doc, s.scope, insertNodes(scopeChildren(doc, s.scope), null, null, [inst])));
      set({ selection: [inst.id] });
      return true;
    },
    deleteMonad(monadId) {
      const s = get();
      let used = false;
      walk(s.doc.children, (n) => {
        if (n.type === "instance" && n.monadId === monadId) used = true;
      });
      for (const m of s.doc.monads) walk(m.children, (n) => {
        if (n.type === "instance" && n.monadId === monadId) used = true;
      });
      if (used) return;
      get().commit((d) => ({ ...d, monads: d.monads.filter((m) => m.id !== monadId) }));
    },
    renameMonad(monadId, name) {
      get().commit((d) => ({ ...d, monads: d.monads.map((m) => (m.id === monadId ? { ...m, name } : m)) }), `rename-monad:${monadId}`);
    },
  };
});

/** Selector helpers. */
export function useScopeNodes(): SceneNode[] {
  return useDocStore((s) => scopeChildren(s.doc, s.scope));
}

export function monadInUse(doc: Doc, monadId: string): boolean {
  let used = false;
  const check = (n: SceneNode) => {
    if (n.type === "instance" && n.monadId === monadId) used = true;
  };
  walk(doc.children, check);
  for (const m of doc.monads) walk(m.children, check);
  return used;
}

export { newPath, newGroup };

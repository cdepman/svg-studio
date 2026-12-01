// Pure, immutable operations on the node tree. Every function returns new
// arrays/objects along the changed path and shares everything else, so React
// memoization and undo snapshots stay cheap.
import type { Doc, EditScope, GroupNode, Monad, SceneNode } from "./types";
import { multiply } from "./matrix";
import { uid } from "./ids";
import { newGroup } from "./defaults";

export function scopeChildren(doc: Doc, scope: EditScope): SceneNode[] {
  if (scope.kind === "doc") return doc.children;
  return doc.monads.find((m) => m.id === scope.monadId)?.children ?? [];
}

export function withScopeChildren(doc: Doc, scope: EditScope, children: SceneNode[]): Doc {
  if (scope.kind === "doc") return { ...doc, children };
  return { ...doc, monads: doc.monads.map((m) => (m.id === scope.monadId ? { ...m, children } : m)) };
}

export function findMonad(doc: Doc, id: string): Monad | undefined {
  return doc.monads.find((m) => m.id === id);
}

export function walk(nodes: SceneNode[], fn: (n: SceneNode, parent: GroupNode | null, depth: number) => void, parent: GroupNode | null = null, depth = 0) {
  for (const n of nodes) {
    fn(n, parent, depth);
    if (n.type === "group") walk(n.children, fn, n, depth + 1);
  }
}

export function findNode(nodes: SceneNode[], id: string): SceneNode | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.type === "group") {
      const f = findNode(n.children, id);
      if (f) return f;
    }
  }
  return null;
}

export interface Location {
  parentId: string | null;
  index: number;
  siblings: SceneNode[];
}

export function locate(nodes: SceneNode[], id: string, parentId: string | null = null): Location | null {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.id === id) return { parentId, index: i, siblings: nodes };
    if (n.type === "group") {
      const f = locate(n.children, id, n.id);
      if (f) return f;
    }
  }
  return null;
}

/** Ids of a node's ancestors, nearest last. */
export function ancestors(nodes: SceneNode[], id: string): string[] {
  const out: string[] = [];
  const rec = (list: SceneNode[], trail: string[]): boolean => {
    for (const n of list) {
      if (n.id === id) {
        out.push(...trail);
        return true;
      }
      if (n.type === "group" && rec(n.children, [...trail, n.id])) return true;
    }
    return false;
  };
  rec(nodes, []);
  return out;
}

export function updateNode(nodes: SceneNode[], id: string, fn: (n: SceneNode) => SceneNode): SceneNode[] {
  let changed = false;
  const out = nodes.map((n) => {
    if (n.id === id) {
      const next = fn(n);
      if (next !== n) changed = true;
      return next;
    }
    if (n.type === "group") {
      const kids = updateNode(n.children, id, fn);
      if (kids !== n.children) {
        changed = true;
        return { ...n, children: kids };
      }
    }
    return n;
  });
  return changed ? out : nodes;
}

export function updateNodes(nodes: SceneNode[], ids: string[], fn: (n: SceneNode) => SceneNode): SceneNode[] {
  return ids.reduce((acc, id) => updateNode(acc, id, fn), nodes);
}

export function removeNodes(nodes: SceneNode[], ids: Set<string>): SceneNode[] {
  let changed = false;
  const out: SceneNode[] = [];
  for (const n of nodes) {
    if (ids.has(n.id)) {
      changed = true;
      continue;
    }
    if (n.type === "group") {
      const kids = removeNodes(n.children, ids);
      if (kids !== n.children) {
        changed = true;
        out.push({ ...n, children: kids });
        continue;
      }
    }
    out.push(n);
  }
  return changed ? out : nodes;
}

/** Insert nodes into a parent (null = root of the list) at an index (default: on top). */
export function insertNodes(nodes: SceneNode[], parentId: string | null, index: number | null, items: SceneNode[]): SceneNode[] {
  if (parentId === null) {
    const i = index === null ? nodes.length : Math.max(0, Math.min(nodes.length, index));
    return [...nodes.slice(0, i), ...items, ...nodes.slice(i)];
  }
  return updateNode(nodes, parentId, (p) => (p.type === "group" ? { ...p, children: insertNodes(p.children, null, index, items) } : p));
}

/** Deep clone with fresh ids (for duplicate / paste). */
export function cloneNode(n: SceneNode): SceneNode {
  const base = { ...n, id: uid(), modifiers: n.modifiers.map((m) => ({ ...m, id: uid("m") })) };
  if (n.type === "group") return { ...(base as GroupNode), children: n.children.map(cloneNode) };
  return base as SceneNode;
}

/** Keep only the top-most ids: drop any id whose ancestor is also in the set. */
export function topLevelIds(nodes: SceneNode[], ids: string[]): string[] {
  const set = new Set(ids);
  return ids.filter((id) => !ancestors(nodes, id).some((a) => set.has(a)));
}

/** Sort ids by paint order (back to front), depth-first. */
export function inPaintOrder(nodes: SceneNode[], ids: string[]): string[] {
  const order: string[] = [];
  walk(nodes, (n) => order.push(n.id));
  const set = new Set(ids);
  return order.filter((id) => set.has(id));
}

/** Group nodes. The group lands where the top-most selected node was, inside that node's parent. */
export function groupNodes(nodes: SceneNode[], ids: string[], name = "Group"): { nodes: SceneNode[]; groupId: string | null } {
  const top = inPaintOrder(nodes, topLevelIds(nodes, ids));
  if (!top.length) return { nodes, groupId: null };
  const items = top.map((id) => findNode(nodes, id)!) as SceneNode[];
  const anchor = locate(nodes, top[top.length - 1])!;
  // Index of the anchor after removing the grouped siblings that sit below it.
  const removedBefore = anchor.siblings.slice(0, anchor.index).filter((s) => top.includes(s.id)).length;
  const g = newGroup(items, name);
  let next = removeNodes(nodes, new Set(top));
  next = insertNodes(next, anchor.parentId, anchor.index - removedBefore, [g]);
  return { nodes: next, groupId: g.id };
}

/** Ungroup: children move up a level, carrying the group's transform and opacity. */
export function ungroup(nodes: SceneNode[], id: string): { nodes: SceneNode[]; childIds: string[] } {
  const g = findNode(nodes, id);
  const loc = locate(nodes, id);
  if (!g || g.type !== "group" || !loc) return { nodes, childIds: [] };
  const kids = g.children.map((c) => ({ ...c, transform: multiply(g.transform, c.transform), opacity: c.opacity * g.opacity }));
  let next = removeNodes(nodes, new Set([id]));
  next = insertNodes(next, loc.parentId, loc.index, kids);
  return { nodes: next, childIds: kids.map((k) => k.id) };
}

export type ZMove = "forward" | "backward" | "front" | "back";

/** Reorder within each node's own sibling list. */
export function moveZ(nodes: SceneNode[], ids: string[], dir: ZMove): SceneNode[] {
  const reorder = (list: SceneNode[]): SceneNode[] => {
    const sel = list.filter((n) => ids.includes(n.id));
    let out = list.map((n) => (n.type === "group" ? { ...n, children: reorder(n.children) } : n));
    if (!sel.length) return out;
    if (dir === "front" || dir === "back") {
      const rest = out.filter((n) => !ids.includes(n.id));
      const picked = out.filter((n) => ids.includes(n.id));
      return dir === "front" ? [...rest, ...picked] : [...picked, ...rest];
    }
    out = [...out];
    if (dir === "forward") {
      for (let i = out.length - 2; i >= 0; i--) {
        if (ids.includes(out[i].id) && !ids.includes(out[i + 1].id)) [out[i], out[i + 1]] = [out[i + 1], out[i]];
      }
    } else {
      for (let i = 1; i < out.length; i++) {
        if (ids.includes(out[i].id) && !ids.includes(out[i - 1].id)) [out[i], out[i - 1]] = [out[i - 1], out[i]];
      }
    }
    return out;
  };
  return reorder(nodes);
}

/** Move a node to a new parent/index (layers panel drag). Refuses to move a group into itself. */
export function moveNode(nodes: SceneNode[], id: string, parentId: string | null, index: number): SceneNode[] {
  if (parentId && (parentId === id || ancestors(nodes, parentId).includes(id))) return nodes;
  const n = findNode(nodes, id);
  const from = locate(nodes, id);
  if (!n || !from) return nodes;
  let target = index;
  if (from.parentId === parentId && from.index < index) target -= 1;
  return insertNodes(removeNodes(nodes, new Set([id])), parentId, target, [n]);
}

/** Every monad id referenced (directly or through nested monads) by a list of nodes. */
export function referencedMonads(doc: Doc, nodes: SceneNode[], acc = new Set<string>()): Set<string> {
  walk(nodes, (n) => {
    if (n.type === "instance" && !acc.has(n.monadId)) {
      acc.add(n.monadId);
      const m = findMonad(doc, n.monadId);
      if (m) referencedMonads(doc, m.children, acc);
    }
  });
  return acc;
}

/** Matrix from a node's local space to the scope's root space (ancestor transforms, then its own). */
export function worldMatrix(nodes: SceneNode[], id: string): import("./types").Mat {
  const chainIds = [...ancestors(nodes, id), id];
  let m: import("./types").Mat = [1, 0, 0, 1, 0, 0];
  for (const aid of chainIds) {
    const n = findNode(nodes, aid);
    if (n) m = multiply(m, n.transform);
  }
  return m;
}

/** Matrix from a node's PARENT space to root space. */
export function parentMatrix(nodes: SceneNode[], id: string): import("./types").Mat {
  let m: import("./types").Mat = [1, 0, 0, 1, 0, 0];
  for (const aid of ancestors(nodes, id)) {
    const n = findNode(nodes, aid);
    if (n) m = multiply(m, n.transform);
  }
  return m;
}

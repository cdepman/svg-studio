// Layer order as an artist sees it: where the selection sits among the layers it
// actually overlaps. Stepping past a layer on the far side of the page changes
// nothing visible, so those are skipped.
import type { Doc, SceneNode } from "./types";
import type { Box } from "./pathGeom";
import { nodeBounds } from "./bounds";
import { findNode, inPaintOrder, insertNodes, locate, removeNodes, topLevelIds } from "./tree";

export interface Stack {
  /** The selected layers that move, back to front. */
  ids: string[];
  parentId: string | null;
  /** The layers to step through, back to front, without the selection. */
  others: string[];
  /** How many of `others` are behind the selection: 0 = at the back, others.length = in front. */
  position: number;
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Null when the selected layers live in different groups, or there is nothing to reorder against. */
export function stackOf(doc: Doc, nodes: SceneNode[], selection: string[]): Stack | null {
  const ids = inPaintOrder(nodes, topLevelIds(nodes, selection));
  if (!ids.length) return null;
  const top = locate(nodes, ids[ids.length - 1])!;
  if (ids.some((id) => locate(nodes, id)!.parentId !== top.parentId)) return null;
  const rest = top.siblings.filter((n) => !ids.includes(n.id));
  if (!rest.length) return null;
  const boxes = ids.map((id) => nodeBounds(doc, findNode(nodes, id)!, true)).filter((b): b is Box => !!b);
  const touching = rest.filter((n) => {
    const b = n.visible ? nodeBounds(doc, n, true) : null;
    return !!b && boxes.some((x) => overlaps(x, b));
  });
  const others = (touching.length ? touching : rest).map((n) => n.id);
  const below = new Set(top.siblings.slice(0, top.index).map((n) => n.id));
  return { ids, parentId: top.parentId, others, position: others.filter((id) => below.has(id)).length };
}

/** Put the selection at a position in its stack. The two ends are the very back and very front. */
export function placeInStack(nodes: SceneNode[], stack: Stack, position: number): SceneNode[] {
  if (position === stack.position) return nodes;
  const items = stack.ids.map((id) => findNode(nodes, id)).filter((n): n is SceneNode => !!n);
  const rest = removeNodes(nodes, new Set(stack.ids));
  const p = Math.max(0, Math.min(stack.others.length, position));
  let index: number | null;
  if (p === 0) index = 0;
  else if (p === stack.others.length) index = null;
  else {
    const loc = locate(rest, stack.others[p - 1]);
    if (!loc) return nodes; // that layer is gone: stay put rather than jump to the front
    index = loc.index + 1;
  }
  return insertNodes(rest, stack.parentId, index, items);
}

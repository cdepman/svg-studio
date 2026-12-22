// Pure document edits used by gestures (which preview from a fixed base doc on
// every frame). Kept out of the store so they can be unit-tested and reused.
import type { Doc, EditScope, Mat, Modifier, Pt, SceneNode } from "../model/types";
import { chain, invert, rotateAbout, translate } from "../model/matrix";
import { baseBounds } from "../model/bounds";
import { boxCenter } from "../model/pathGeom";
import { findNode, parentMatrix, scopeChildren, topLevelIds, updateNode, withScopeChildren } from "../model/tree";
import { transformModifiers } from "../model/modifiers";

/** Apply a scope-space transform to nodes (and carry their modifiers along). */
export function transformNodes(doc: Doc, scope: EditScope, ids: string[], m: Mat): Doc {
  const nodes = scopeChildren(doc, scope);
  const top = topLevelIds(nodes, ids);
  let next = nodes;
  for (const id of top) {
    const pm = parentMatrix(next, id);
    const local = chain(pm, m, invert(pm)); // parent-space version of m
    next = updateNode(next, id, (n: SceneNode) => ({
      ...n,
      transform: chain(n.transform, local),
      modifiers: transformModifiers(n.modifiers, local),
    }));
  }
  return withScopeChildren(doc, scope, next);
}

/** Modifiers that arrange copies around a fixed point on the canvas (the crosshair). */
const isArrangement = (m: Modifier) => m.enabled && m.kind !== "echo";

/** Does this modifier place copies by the shape's box center, and not only by its crosshair? */
function usesBoxCenter(m: Modifier): boolean {
  if (!m.enabled || m.kind === "mirror") return false;
  return m.kind !== "radial" || m.radius !== 0 || m.mirror || !m.rotateCopies;
}

/**
 * Turn nodes by `deg`. A node with a ring, mirror or scatter turns in place: its
 * crosshair stays put, so every copy changes its angle to the center and the
 * arrangement itself doesn't move. Plain selections turn together about `pivot`.
 */
export function turnNodes(doc: Doc, scope: EditScope, ids: string[], deg: number, pivot: Pt): Doc {
  const nodes = scopeChildren(doc, scope);
  const top = topLevelIds(nodes, ids);
  if (!top.some((id) => findNode(nodes, id)?.modifiers.some(isArrangement))) return transformNodes(doc, scope, ids, rotateAbout(deg, pivot));
  let next = nodes;
  for (const id of top) {
    const pm = parentMatrix(next, id);
    next = updateNode(next, id, (n: SceneNode) => {
      const b = baseBounds(doc, n);
      if (!b) return n;
      const c = boxCenter(b);
      let turn = chain(translate(-c.x, -c.y), pm, rotateAbout(deg, { x: pm[4], y: pm[5] }), invert(pm), translate(c.x, c.y));
      const first = n.modifiers.findIndex(isArrangement);
      if (n.modifiers.slice(Math.max(0, first)).some(usesBoxCenter)) {
        // An uneven shape's box center shifts as it turns, which would swing the copies: hold it still.
        const tb = baseBounds(doc, { ...n, transform: chain(n.transform, turn) });
        const tc = tb ? boxCenter(tb) : c;
        turn = chain(turn, translate(c.x - tc.x, c.y - tc.y));
      }
      // An echo trail inside the ring is part of the shape, so it turns too.
      const modifiers = n.modifiers.map((m, i) => (m.kind === "echo" && i < first ? transformModifiers([m], turn)[0] : m));
      return { ...n, transform: chain(n.transform, turn), modifiers };
    });
  }
  return withScopeChildren(doc, scope, next);
}

export function updateInScope(doc: Doc, scope: EditScope, id: string, fn: (n: SceneNode) => SceneNode): Doc {
  return withScopeChildren(doc, scope, updateNode(scopeChildren(doc, scope), id, fn));
}

// Pure document edits used by gestures (which preview from a fixed base doc on
// every frame). Kept out of the store so they can be unit-tested and reused.
import type { Doc, EditScope, Mat, SceneNode } from "../model/types";
import { chain, invert } from "../model/matrix";
import { parentMatrix, scopeChildren, topLevelIds, updateNode, withScopeChildren } from "../model/tree";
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

export function updateInScope(doc: Doc, scope: EditScope, id: string, fn: (n: SceneNode) => SceneNode): Doc {
  return withScopeChildren(doc, scope, updateNode(scopeChildren(doc, scope), id, fn));
}

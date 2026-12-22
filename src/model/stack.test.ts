import { describe, expect, it } from "vitest";
import { newDoc, newGroup } from "./defaults";
import { placeInStack, stackOf } from "./stack";
import type { Doc, SceneNode } from "./types";

/** A 10x10 layer at x, as an opaque box. */
const box = (id: string, x: number): SceneNode =>
  ({ ...newGroup([], id), id, type: "raw", svg: "", box: { x: 0, y: 0, w: 10, h: 10 }, transform: [1, 0, 0, 1, x, 0] }) as unknown as SceneNode;
const docWith = (children: SceneNode[]): Doc => ({ ...newDoc(), children });
const ids = (nodes: SceneNode[]) => nodes.map((n) => n.id).join("");

describe("layer order", () => {
  // a, b, c, d overlap each other; x and y are far away.
  const nodes = [box("a", 0), box("x", 500), box("b", 2), box("y", 600), box("c", 4), box("d", 6)];
  const doc = docWith(nodes);

  it("counts only the layers the selection overlaps", () => {
    const s = stackOf(doc, nodes, ["b"])!;
    expect(s.others).toEqual(["a", "c", "d"]);
    expect(s.position).toBe(1);
  });

  it("steps past what it overlaps, and the ends are the very back and front", () => {
    const s = stackOf(doc, nodes, ["b"])!;
    expect(ids(placeInStack(nodes, s, 2))).toBe("axycbd");
    expect(ids(placeInStack(nodes, s, 0))).toBe("baxycd");
    expect(ids(placeInStack(nodes, s, 3))).toBe("axycdb");
    expect(placeInStack(nodes, s, 1)).toBe(nodes);
  });

  it("moves several selected layers together and keeps their own order", () => {
    const s = stackOf(doc, nodes, ["c", "a"])!;
    expect(ids(placeInStack(nodes, s, 2))).toBe("xbydac");
  });

  it("falls back to every sibling when nothing overlaps", () => {
    expect(stackOf(doc, nodes, ["x"])!.others).toEqual(["a", "b", "y", "c", "d"]);
  });

  it("stays inside the group, and says no across groups or with nothing to pass", () => {
    const g = { ...newGroup([box("p", 0), box("q", 1)], "g"), id: "g" };
    const list = [box("a", 0), g];
    const d = docWith(list);
    const s = stackOf(d, list, ["p"])!;
    expect(s.parentId).toBe("g");
    const after = placeInStack(list, s, 1)[1];
    expect(after.type === "group" && ids(after.children)).toBe("qp");
    expect(stackOf(d, list, ["a", "p"])).toBeNull();
    expect(stackOf(docWith([box("a", 0)]), [box("a", 0)], ["a"])).toBeNull();
  });
});

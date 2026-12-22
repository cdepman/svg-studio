import { describe, expect, it } from "vitest";
import { localBounds, nodeBounds } from "./bounds";
import { defaultStyle, newDoc, newGroup, newInstance, newPath } from "./defaults";
import { rectPath } from "./pathGeom";
import type { Monad } from "./types";

describe("bounds cache", () => {
  it("recomputes instance and parent group bounds when a monad definition changes", () => {
    const monad1: Monad = {
      id: "mo1",
      name: "Box",
      createdAt: 0,
      children: [newPath([rectPath(0, 0, 20, 20)], defaultStyle())],
    };
    const inst = newInstance("mo1", "Box");
    const grp = newGroup([inst], "Wrapper");
    const doc1 = { ...newDoc(), monads: [monad1], children: [grp] };

    expect(localBounds(doc1, inst)).toEqual({ x: 0, y: 0, w: 20, h: 20 });
    expect(nodeBounds(doc1, grp, true)).toEqual({ x: 0, y: 0, w: 20, h: 20 });

    // Edit the monad while keeping the exact same `inst` and `grp` object references.
    const monad2: Monad = {
      ...monad1,
      children: [newPath([rectPath(0, 0, 100, 50)], defaultStyle())],
    };
    const doc2 = { ...doc1, monads: [monad2] };

    expect(localBounds(doc2, inst)).toEqual({ x: 0, y: 0, w: 100, h: 50 });
    expect(nodeBounds(doc2, grp, true)).toEqual({ x: 0, y: 0, w: 100, h: 50 });
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { useDocStore } from "./docStore";
import { newDoc, newPath, defaultStyle } from "../model/defaults";
import { rectPath } from "../model/pathGeom";
import { pathArea } from "../geometry/paperOps";
import type { PathNode } from "../model/types";

const box = (x: number, y: number, w: number, h: number, name = "r") => newPath([rectPath(x, y, w, h)], defaultStyle(), name);
const s = () => useDocStore.getState();

beforeEach(() => {
  s().load("test", newDoc("t"));
});

describe("history", () => {
  it("commit, undo, redo", () => {
    const a = box(0, 0, 10, 10);
    s().addNodes([a]);
    expect(s().doc.children).toHaveLength(1);
    s().undo();
    expect(s().doc.children).toHaveLength(0);
    s().redo();
    expect(s().doc.children).toHaveLength(1);
  });

  it("a gesture with many live updates is one undo step", () => {
    s().addNodes([box(0, 0, 10, 10)]);
    const before = s().past.length;
    s().beginGesture();
    for (let i = 1; i <= 20; i++) s().live((d) => ({ ...d, width: 2000 + i }));
    s().endGesture();
    expect(s().doc.width).toBe(2020);
    expect(s().past.length).toBe(before + 1);
    s().undo();
    expect(s().doc.width).toBe(2000);
  });

  it("a gesture that changes nothing adds no history", () => {
    const before = s().past.length;
    s().beginGesture();
    s().endGesture();
    expect(s().past.length).toBe(before);
  });
});

describe("shape operations", () => {
  it("unite merges two overlapping squares into one path", () => {
    const a = box(0, 0, 10, 10, "a");
    const b = box(5, 0, 10, 10, "b");
    s().addNodes([a, b]);
    s().select([a.id, b.id]);
    s().boolean("unite");
    expect(s().doc.children).toHaveLength(1);
    const n = s().doc.children[0] as PathNode;
    expect(Math.abs(pathArea(n.paths))).toBeCloseTo(150, 0);
    s().undo();
    expect(s().doc.children).toHaveLength(2);
  });

  it("group and ungroup round-trip", () => {
    const a = box(0, 0, 10, 10);
    const b = box(20, 0, 10, 10);
    s().addNodes([a, b]);
    s().select([a.id, b.id]);
    s().group();
    expect(s().doc.children).toHaveLength(1);
    expect(s().doc.children[0].type).toBe("group");
    s().ungroupSelection();
    expect(s().doc.children.map((n) => n.id)).toEqual([a.id, b.id]);
  });
});

describe("monads", () => {
  it("make monad replaces the selection with an instance in one step", () => {
    const a = box(0, 0, 10, 10);
    s().addNodes([a]);
    s().select([a.id]);
    const before = s().past.length;
    s().makeMonad();
    expect(s().doc.monads).toHaveLength(1);
    expect(s().doc.children).toHaveLength(1);
    expect(s().doc.children[0].type).toBe("instance");
    expect(s().past.length).toBe(before + 1);
  });

  it("a monad in use cannot be deleted", () => {
    const a = box(0, 0, 10, 10);
    s().addNodes([a]);
    s().select([a.id]);
    s().makeMonad();
    const id = s().doc.monads[0].id;
    s().deleteMonad(id);
    expect(s().doc.monads).toHaveLength(1);
    s().select([s().doc.children[0].id]);
    s().deleteSelection();
    s().deleteMonad(id);
    expect(s().doc.monads).toHaveLength(0);
  });

  it("modifiers attach to the selected node", () => {
    const a = box(0, 0, 10, 10);
    s().addNodes([a]);
    s().addModifier(a.id, "radial");
    expect(s().doc.children[0].modifiers[0].kind).toBe("radial");
  });
});

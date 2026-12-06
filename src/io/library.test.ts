import { describe, expect, it } from "vitest";
import { itemFromMonad, itemFromSelection, libraryItemSvg, monadsToAdd, parseLibraryItemSvg } from "./library";
import { defaultStyle, newDoc, newInstance, newPath } from "../model/defaults";
import { rectPath } from "../model/pathGeom";
import { translate } from "../model/matrix";
import type { Doc, Monad } from "../model/types";

function docWithNestedMonad(): { doc: Doc; outer: Monad; inner: Monad } {
  const inner: Monad = { id: "moInner", name: "Petal", createdAt: 1, children: [newPath([rectPath(-5, -10, 10, 20)], defaultStyle())] };
  const outer: Monad = { id: "moOuter", name: "Flower", createdAt: 2, children: [newInstance("moInner", "Petal", translate(0, -20)), newInstance("moInner", "Petal", translate(0, 20))] };
  const doc = { ...newDoc("Garden"), monads: [inner, outer], children: [newInstance("moOuter", "Flower", translate(500, 500))] };
  return { doc, outer, inner };
}

describe("monad library", () => {
  it("saves a monad with the monads it uses", () => {
    const { doc, outer } = docWithNestedMonad();
    const item = itemFromMonad(doc, outer);
    expect(item.deps.map((m) => m.id)).toEqual(["moInner"]);
    expect(item.source).toBe("Garden");
  });

  it("harvests a selection without touching the design", () => {
    const doc = newDoc("Archive piece");
    const a = { ...newPath([rectPath(100, 100, 50, 50)], defaultStyle()), id: "pa" };
    const b = { ...newPath([rectPath(300, 100, 50, 50)], defaultStyle()), id: "pb" };
    doc.children = [a, b];
    const before = JSON.stringify(doc);
    const item = itemFromSelection(doc, doc.children, ["pa", "pb"])!;
    expect(JSON.stringify(doc)).toBe(before);
    expect(item.monad.children).toHaveLength(2);
    expect(item.source).toBe("Archive piece");
  });

  it("round-trips through its SVG file", () => {
    const { doc, outer } = docWithNestedMonad();
    const item = { ...itemFromMonad(doc, outer), tags: ["flowers", "pink"] };
    const svg = libraryItemSvg(item);
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
    expect(parseLibraryItemSvg(svg)).toEqual(item);
    expect(parseLibraryItemSvg('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBeNull();
  });

  it("doesn't add monads a design already has when placing again", () => {
    const { doc, outer } = docWithNestedMonad();
    const item = itemFromMonad(doc, outer);
    expect(monadsToAdd(newDoc(), item).map((m) => m.id)).toEqual(["moOuter", "moInner"]);
    expect(monadsToAdd(doc, item)).toEqual([]);
  });
});

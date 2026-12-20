import { describe, expect, it } from "vitest";
import { shapeFor } from "./shapeTool";
import { useUiStore } from "../store/uiStore";
import { pathsBounds } from "../model/pathGeom";

const size = (kind: "rect" | "ellipse", constrain: boolean) => {
  useUiStore.getState().setSettings({ shapeKind: kind });
  const b = pathsBounds([shapeFor({ x: 100, y: 100 }, { x: 140, y: 110 }, constrain)])!;
  return [Math.round(b.w), Math.round(b.h)];
};

describe("shape tool", () => {
  it("follows the drag freely by default", () => {
    expect(size("rect", false)).toEqual([80, 20]);
    expect(size("ellipse", false)).toEqual([80, 20]);
  });
  it("makes a perfect square or circle when constrained", () => {
    expect(size("rect", true)).toEqual([80, 80]);
    expect(size("ellipse", true)).toEqual([80, 80]);
  });
});

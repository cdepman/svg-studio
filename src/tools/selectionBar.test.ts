import { beforeEach, describe, expect, it } from "vitest";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { newGroup } from "../model/defaults";
import { selectTool } from "./selectTool";
import type { ToolEvent } from "./types";

const ds = () => useDocStore.getState();
const ui = () => useUiStore.getState();
const ev = (x: number, y: number, topId: string | null = null, handle: string | null = null): ToolEvent => ({
  p: { x, y }, screen: { x, y }, pressure: 0.5, pointerType: "pen", target: { topId, leafId: topId, copy: null, handle }, taps: 1, alt: false, shift: false, k: 1,
});
const drag = (from: ToolEvent, dx: number) => {
  selectTool.down(from);
  selectTool.move(ev(from.p.x + dx, from.p.y));
  selectTool.up(ev(from.p.x + dx, from.p.y));
};
const xs = () => ds().doc.children.map((n) => n.transform[4]);

describe("Move and Copy on the selection bar", () => {
  beforeEach(() => {
    ds().newDocument();
    ds().commit((d) => ({ ...d, children: [{ ...newGroup([], "a"), id: "a" }, { ...newGroup([], "b"), id: "b" }] }));
    ds().select(["a"]);
    ui().setMulti(false);
    ui().setSelAction(null);
  });

  it("moves the selection from anywhere, even over another layer, and stays on", () => {
    ui().setSelAction("move");
    drag(ev(300, 300, "b"), 50);
    expect(xs()).toEqual([50, 0]);
    expect(ui().selAction).toBe("move");
  });

  it("works while Multi is on", () => {
    ui().setMulti(true);
    ui().setSelAction("move");
    drag(ev(300, 300), 50);
    expect(xs()).toEqual([50, 0]);
  });

  it("pulls out one copy as one undo step, then turns itself off", () => {
    ui().setSelAction("copy");
    const steps = ds().past.length;
    drag(ev(300, 300), 50);
    expect(xs()).toEqual([0, 50, 0]);
    expect(ui().selAction).toBeNull();
    expect(ds().past.length).toBe(steps + 1);
    ds().undo();
    expect(xs()).toEqual([0, 0]);
  });

  it("treats a tap as an ordinary tap, with no stray copy", () => {
    ui().setSelAction("copy");
    drag(ev(300, 300, "b"), 1);
    expect(ds().selection).toEqual(["b"]);
    expect(xs()).toEqual([0, 0]);
    expect(ds().gestureBase).toBeNull();
    expect(ui().selAction).toBeNull();
  });

  it("copies when dragged straight off the Copy button", () => {
    drag(ev(300, 300, null, "sel:copy"), 50);
    expect(xs()).toEqual([0, 50, 0]);
  });
});

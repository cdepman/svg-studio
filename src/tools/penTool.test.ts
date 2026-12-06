import { finishPen, penInProgress, penTool, penUndo } from "./penTool";
import { useDocStore } from "../store/docStore";
import type { ToolEvent } from "./types";

const ev = (x: number, y: number): ToolEvent => ({
  p: { x, y },
  screen: { x, y },
  pressure: 0.5,
  pointerType: "pen",
  target: { topId: null, leafId: null, copy: null, handle: null },
  taps: 1,
  alt: false,
  shift: false,
  k: 1,
});

const tap = (x: number, y: number) => {
  penTool.down(ev(x, y));
  penTool.up(ev(x, y));
};

describe("pen undo", () => {
  beforeEach(() => {
    finishPen();
    useDocStore.getState().newDocument();
  });

  it("removes the last pen point instead of the previous shape", () => {
    tap(0, 0);
    tap(100, 0);
    finishPen(false);
    const shapes = useDocStore.getState().doc.children.length;
    expect(shapes).toBe(1);

    tap(0, 100);
    tap(100, 100);
    tap(50, 150);
    expect(penUndo()).toBe(true);
    expect(useDocStore.getState().doc.children.length).toBe(shapes);
    finishPen(false);
    expect(useDocStore.getState().doc.children.length).toBe(2);
  });

  it("falls through when no pen path is open", () => {
    expect(penInProgress()).toBe(false);
    expect(penUndo()).toBe(false);
  });
});

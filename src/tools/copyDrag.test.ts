import { beforeEach, describe, expect, it } from "vitest";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { defaultStyle, newPath } from "../model/defaults";
import { rectPath } from "../model/pathGeom";
import { selectTool } from "./selectTool";
import type { ToolEvent } from "./types";

let id = "";
const ds = () => useDocStore.getState();
const ui = () => useUiStore.getState();
const ev = (x: number, hit: string | null): ToolEvent => ({
  p: { x, y: 50 },
  screen: { x, y: 50 },
  pressure: 0.5,
  pointerType: "pen",
  target: { topId: hit, leafId: hit, copy: null, handle: null },
  taps: 1,
  alt: ui().altHeld || ui().altLatched,
  shift: false,
  k: 1,
});
const drag = (from: number, to: number) => {
  selectTool.down(ev(from, id));
  selectTool.move(ev(to, null));
  selectTool.up(ev(to, null));
};

beforeEach(() => {
  ds().commit((d) => ({ ...d, children: [] }));
  const n = newPath([rectPath(0, 0, 100, 100)], defaultStyle("#f00"), "Square");
  id = n.id;
  ds().addNodes([n]);
  ds().select([id]);
  ui().setMulti(false);
  ui().setAltLatched(true);
});

describe("Copy picked on the puck, then a Pencil drag", () => {
  it("drags out one copy, then turns itself off", () => {
    drag(50, 150);
    expect(ds().doc.children).toHaveLength(2);
    expect(ui().altLatched).toBe(false);
    ds().undo();
    expect(ds().doc.children).toHaveLength(1);
  });

  it("stays on through a tap that only selects", () => {
    drag(50, 50);
    expect(ds().doc.children).toHaveLength(1);
    expect(ui().altLatched).toBe(true);
  });

  it("copies an already selected shape while Multi is on", () => {
    ui().setMulti(true);
    drag(50, 150);
    expect(ds().doc.children).toHaveLength(2);
  });
});

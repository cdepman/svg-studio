import { beforeEach, describe, expect, it } from "vitest";
import { useDocStore } from "../store/docStore";
import { useUiStore } from "../store/uiStore";
import { newDoc, newModifier, newPath, defaultStyle } from "../model/defaults";
import { ellipsePath } from "../model/pathGeom";
import { listBounds, placeScale } from "../model/bounds";
import { itemFromSelection } from "../io/library";
import { exportSvg } from "../io/exportSvg";
import { embedDoc } from "../io/studioSvg";
import { addRing, itemFromFile, placeDroppedFiles, placeItem } from "./fileActions";

const ds = () => useDocStore.getState();
const middle = () => {
  const b = listBounds(ds().doc, ds().doc.children.slice(-1))!;
  return { x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w };
};
const dot = (cx: number, cy: number, r: number) => newPath([ellipsePath(cx, cy, r, r)], defaultStyle());

beforeEach(() => {
  ds().load("t", newDoc());
  useUiStore.getState().setTool("pencil");
});

describe("placing monads on the canvas", () => {
  const item = () => {
    const n = dot(900, 40, 150);
    return itemFromSelection({ ...newDoc(), children: [n] }, [n], [n.id])!;
  };

  it("lands centered on the drop point, selected, in one undo step", () => {
    expect(placeItem(item(), { x: 300, y: 1200 })).toBe(true);
    expect(middle().x).toBeCloseTo(300);
    expect(middle().y).toBeCloseTo(1200);
    expect(middle().w).toBeCloseTo(300);
    expect(ds().selection).toEqual([ds().doc.children[0].id]);
    expect(useUiStore.getState().tool).toBe("select");
    ds().undo();
    expect(ds().doc.children).toHaveLength(0);
    expect(ds().doc.monads).toHaveLength(0);
  });

  it("reuses the monad the second time", () => {
    const i = item();
    placeItem(i, { x: 0, y: 0 });
    placeItem(i, { x: 500, y: 500 });
    expect(ds().doc.monads).toHaveLength(1);
    expect(ds().doc.children).toHaveLength(2);
  });

  it("reuses a starter motif already in the design, even when it was read again", () => {
    for (let n = 0; n < 2; n++) {
      const i = item();
      placeItem({ ...i, monad: { ...i.monad, starter: "claw" } }, { x: 0, y: 0 });
    }
    expect(ds().doc.monads).toHaveLength(1);
  });

  it("refuses to put a monad inside itself", () => {
    const i = item();
    placeItem(i, { x: 0, y: 0 });
    ds().enterMonad(i.monad.id);
    expect(placeItem(i, { x: 0, y: 0 })).toBe(false);
    expect(ds().doc.monads[0].children).toHaveLength(1);
  });

  it("only resizes artwork that is far too big or small", () => {
    const board = { width: 2000, height: 2000 };
    expect(placeScale({ x: 0, y: 0, w: 500, h: 300 }, board)).toBe(1);
    expect(placeScale({ x: 0, y: 0, w: 8000, h: 300 }, board) * 8000).toBeCloseTo(800);
    expect(placeScale({ x: 0, y: 0, w: 10, h: 10 }, board) * 10).toBeCloseTo(300);
  });
});

describe("dropping files", () => {
  const file = (text: string, name: string) => Object.assign(new File([text], name), { text: async () => text });

  it("a plain SVG lands where it was dropped", async () => {
    await placeDroppedFiles([file('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><path d="M0 0H200V200H0Z" fill="#f00"/></svg>', "square.svg")], { x: 700, y: 800 });
    expect(ds().doc.monads[0].name).toBe("square");
    expect(middle().x).toBeCloseTo(700);
    expect(middle().y).toBeCloseTo(800);
  });

  it("a design saved by the studio keeps its live repeats, still centered", async () => {
    const n = dot(1000, 700, 60);
    n.modifiers = [newModifier("radial", { center: { x: 1000, y: 1000 }, w: 120, h: 120 })];
    const doc = { ...newDoc("Ring"), children: [n] };
    const f = file(embedDoc(exportSvg(doc), doc), "ring.svg");
    const item = await itemFromFile(f);
    expect(JSON.stringify(item.monad)).toContain('"radial"');
    await placeDroppedFiles([f], { x: 400, y: 500 });
    expect(middle().x).toBeCloseTo(400);
    expect(middle().y).toBeCloseTo(500);
  });
});

describe("making a monad from a ring", () => {
  it("keeps the ring where it was", () => {
    const n = dot(700, 500, 60);
    n.modifiers = [newModifier("radial", { center: { x: 700, y: 900 }, w: 120, h: 120 })];
    ds().load("t", { ...newDoc(), children: [n] });
    const before = middle();
    ds().select([n.id]);
    ds().makeMonad();
    expect(middle().x).toBeCloseTo(before.x);
    expect(middle().y).toBeCloseTo(before.y);
    expect(middle().w).toBeCloseTo(before.w);
  });
});

describe("starting from a ring", () => {
  it("adds one live ring around the middle of the artboard, in one undo step", () => {
    const n = dot(300, 300, 90);
    addRing(itemFromSelection({ ...newDoc(), children: [n] }, [n], [n.id])!);
    expect(ds().doc.children).toHaveLength(1);
    expect(ds().doc.children[0].modifiers[0].kind).toBe("radial");
    expect(middle().x).toBeCloseTo(1000);
    expect(middle().y).toBeCloseTo(1000);
    expect(middle().w).toBeLessThan(2000);
    expect(ds().selection).toEqual([ds().doc.children[0].id]);
    ds().undo();
    expect(ds().doc.children).toHaveLength(0);
    expect(ds().doc.monads).toHaveLength(0);
  });
});

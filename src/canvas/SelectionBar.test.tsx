import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { OrderControl } from "./SelectionBar";
import { useDocStore } from "../store/docStore";
import { defaultStyle, newPath } from "../model/defaults";
import { rectPath } from "../model/pathGeom";

const ds = () => useDocStore.getState();
const order = () => ds().doc.children.map((n) => n.id).join("");
const settle = () => new Promise((r) => setTimeout(r, 20));
let root: Root | null = null;
let slider: HTMLElement;

beforeEach(async () => {
  ds().newDocument();
  // Four overlapping squares; "d" arrives in a step of its own.
  const square = (id: string) => ({ ...newPath([rectPath(0, 0, 10, 10)], defaultStyle(), id), id });
  ds().commit((d) => ({ ...d, children: ["a", "b", "c"].map(square) }));
  ds().commit((d) => ({ ...d, children: [...d.children, square("d")] }));
  ds().select(["a"]);
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  flushSync(() => root!.render(<OrderControl />));
  await settle();
  slider = host.querySelector<HTMLElement>("[role=slider]")!;
  slider.querySelector<HTMLElement>(".sel-track")!.getBoundingClientRect = () => ({ left: 0, width: 300 }) as DOMRect;
});

afterEach(() => {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
});

const press = async (key: string) => {
  slider.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  await settle();
};
const pointer = async (type: string, clientX: number) => {
  slider.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, button: 0 }));
  await settle();
};

describe("Order slider", () => {
  it("steps with the arrow keys, and Home and End go to the ends", async () => {
    expect(slider.tabIndex).toBe(0);
    await press("ArrowRight");
    expect(order()).toBe("bacd");
    await press("End");
    expect(order()).toBe("bcda");
    await press("ArrowRight");
    expect(order()).toBe("bcda");
    await press("ArrowDown");
    expect(order()).toBe("bcad");
    await press("Home");
    expect(order()).toBe("abcd");
  });

  it("keeps its keys from also nudging the artwork", async () => {
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    await press("ArrowRight");
    expect(heard).not.toHaveBeenCalled();
    await press("v");
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", heard);
  });

  it("carries on from the layers that are left when undo lands mid-slide", async () => {
    await pointer("pointerdown", 0);
    await pointer("pointermove", 300);
    expect(order()).toBe("bcda");
    ds().undo(); // the slide so far
    ds().undo(); // the step that added "d"
    expect(order()).toBe("abc");
    await settle();
    await pointer("pointermove", 150);
    expect(order()).toBe("bac");
    await pointer("pointerup", 150);
    expect(ds().gestureBase).toBeNull();
    ds().undo();
    expect(order()).toBe("abc");
  });
});
